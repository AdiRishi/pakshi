import {
  Database,
  defineJob,
  defineModule,
  handleJob,
  JobRefused,
  Jobs,
  operation,
  type Json,
} from "@pakshi/runtime";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { afterEach, assert, expect, it, vi } from "vitest";

import { consumeJobs, openRelease, type JobMessage, type JobQueue } from "../../src/index.ts";
import { openKitchen } from "../worker.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      LIMITER: RateLimit;
      IMAGES: ImagesBinding;
      JOBS: JobQueue;
    }
  }
}

afterEach(() => vi.useRealTimers());

const bindings = (queue: JobQueue = env.JOBS) => ({ ...env, JOBS: queue });

async function ready({
  queue,
  ...settings
}: { queue?: JobQueue; preview?: boolean; closesInPreviews?: boolean; closing?: null } = {}) {
  const release = await openKitchen(bindings(queue), settings);
  await Effect.runPromise(release.prepare({ hides: false }));
  await Effect.runPromise(release.tick());
  return release;
}
type Kitchen = Awaited<ReturnType<typeof ready>>;

async function call(
  kitchen: Kitchen,
  operation: "order" | "ping" | "weigh",
  order: string,
  failures = 0,
) {
  const context = createExecutionContext();
  await Effect.runPromise(
    kitchen.invoke(
      { module: "kitchen", operation, input: { order, failures } },
      { waitUntil: (work) => context.waitUntil(work), callSite: null },
    ),
  );
  await waitOnExecutionContext(context);
}

async function staff(kitchen: Kitchen, operation: string, input: Json = {}) {
  const found = kitchen.findStaffOperation("/api/jobs/" + operation);
  if (!found?.run) throw new Error("Unknown operation.");
  return Effect.runPromise(
    kitchen.runStaff(found.run(input), {
      waitUntil: () => {},
      callSite: null,
      staff: { id: "chef", email: null, owner: true, permissions: [] },
    }),
  );
}

const rows = async (sql: string) => (await env.DB.prepare(sql).all()).results;
const attempts = () => rows("SELECT attempt, note FROM kitchen_attempts ORDER BY rowid");

it("delivers a saved job through the queue once its order is committed", async () => {
  const kitchen = await ready();
  await call(kitchen, "order", "soup");
  await vi.waitFor(async () => expect(await attempts()).toEqual([{ attempt: 1, note: "soup" }]));
  await vi.waitFor(async () =>
    expect(await rows("SELECT id, tidied FROM kitchen_orders")).toEqual([
      { id: "soup", tidied: "null" },
    ]),
  );
  expect(await rows("SELECT * FROM jobs_saved")).toEqual([]);
  expect(await staff(kitchen, "list")).toMatchObject({ failures: [] });
});

it("waits twice as long before each retry, and leaves dead letters to their own queue", async () => {
  const requested = async (queue: string, attempts: number) => {
    let delay: number | undefined;
    const body = {
      environment: "kitchen",
      id: "1",
      module: "kitchen",
      name: "tidy",
      payload: null,
    };
    const batch: MessageBatch<JobMessage> = {
      queue,
      messages: [
        {
          id: "1",
          timestamp: new Date(),
          body,
          attempts,
          ack() {},
          retry: (options) => void (delay = options?.delaySeconds),
        },
      ],
      metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
      ackAll() {},
      retryAll() {},
    };
    await consumeJobs(batch, async () => false);
    return delay;
  };
  const delays = await Promise.all([1, 2, 3, 10].map((attempt) => requested("jobs", attempt)));
  expect(delays).toEqual([20, 40, 80, 10_240]);
  expect(await requested("jobs-dead", 1)).toBeUndefined();
});

it("retries a failure under the same ID and forgets it after success", async () => {
  const kitchen = await ready();
  await call(kitchen, "ping", "toast", 1);
  await vi.waitFor(async () => expect(await attempts()).toHaveLength(2), 5000);
  expect(await rows("SELECT count(DISTINCT job) AS jobs FROM kitchen_attempts")).toEqual([
    { jobs: 1 },
  ]);
  await vi.waitFor(async () =>
    expect(await staff(kitchen, "list")).toMatchObject({ failures: [] }),
  );
});

it("keeps a dead letter with its last error until staff run it again", async () => {
  const kitchen = await ready();
  await call(kitchen, "ping", "roast", 3);
  const failed = {
    module: "kitchen",
    name: "notify",
    status: "failed",
    attempts: 3,
    error: "The printer is out of paper (3).",
  };
  await vi.waitFor(
    async () => expect(await staff(kitchen, "list")).toMatchObject({ failures: [failed] }),
    5000,
  );
  const [{ id } = { id: "" }] = await rows("SELECT id FROM jobs_failures");
  await env.DB.prepare(
    "UPDATE jobs_failures SET payload = json_set(payload, '$.failures', 0)",
  ).run();
  expect(await staff(kitchen, "retry", { id: String(id) })).toEqual({ retried: true });
  await vi.waitFor(async () => expect(await attempts()).toHaveLength(4), 5000);
  expect(await staff(kitchen, "retry", { id: String(id) })).toEqual({ retried: false });
  await vi.waitFor(async () =>
    expect(await staff(kitchen, "list")).toMatchObject({ failures: [] }),
  );
  expect(await rows("SELECT count(DISTINCT job) AS jobs FROM kitchen_attempts")).toEqual([
    { jobs: 1 },
  ]);
});

it("forgets a failed job when staff dismiss it, or after 30 days", async () => {
  const kitchen = await ready({ closing: null });
  const failed = async (count: number) =>
    vi.waitFor(
      async () =>
        expect(await rows("SELECT id FROM jobs_failures WHERE status = 'failed'")).toHaveLength(
          count,
        ),
      5000,
    );
  await call(kitchen, "weigh", "Priya's cake", -1);
  await failed(1);
  const [{ id } = { id: "" }] = await rows("SELECT id FROM jobs_failures");
  await env.DB.prepare("UPDATE jobs_failures SET status = 'retrying'").run();
  // The queue still holds this one and would only record it again.
  expect(await staff(kitchen, "dismiss", { id: String(id) })).toEqual({ dismissed: false });
  await env.DB.prepare("UPDATE jobs_failures SET status = 'failed'").run();
  expect(await staff(kitchen, "dismiss", { id: String(id) })).toEqual({ dismissed: true });
  expect(await rows("SELECT * FROM jobs_failures")).toEqual([]);
  expect(await staff(kitchen, "dismiss", { id: String(id) })).toEqual({ dismissed: false });

  await call(kitchen, "weigh", "Sam's cake", -1);
  await failed(1);
  const later = async (days: number) => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + days * 86_400_000 });
    await Effect.runPromise(kitchen.tick());
    vi.useRealTimers();
    return rows("SELECT id FROM jobs_failures");
  };
  expect(await later(29)).toHaveLength(1);
  // Staff have just run it again, and the queue may still refuse it.
  await env.DB.prepare("UPDATE jobs_failures SET status = 'retrying'").run();
  expect(await later(31)).toHaveLength(1);
  expect(await later(36)).toHaveLength(1);
  await env.DB.prepare("UPDATE jobs_failures SET status = 'failed'").run();
  expect(await later(31)).toEqual([]);

  // The Runtime could not delete this row after the retry succeeded.
  await call(kitchen, "weigh", "Noor's cake", -1);
  await failed(1);
  await env.DB.prepare("UPDATE jobs_failures SET status = 'retrying'").run();
  expect(await later(38)).toEqual([]);
});

it("tells the module why the queue gave up, and lets it run the same job again", async () => {
  const kitchen = await ready();
  await call(kitchen, "weigh", "flour", 1);
  const notes = [1, 2, 3].map((attempt) => ({ attempt, note: "flour" }));
  const gaveUp = { attempt: 0, note: "flour: Cannot weigh flour." };
  await vi.waitFor(async () => expect(await attempts()).toEqual([...notes, gaveUp]), 5000);

  const [{ id } = { id: "" }] = await rows("SELECT id FROM jobs_failures");
  await env.DB.prepare(
    "UPDATE jobs_failures SET payload = json_set(payload, '$.failures', 0)",
  ).run();
  const again = (module: string) =>
    Effect.runPromise(
      kitchen.invoke(
        { module, operation: "again", input: String(id) },
        { waitUntil: () => {}, callSite: null },
      ),
    );
  expect(await again("kitchen")).toBe(true);
  await vi.waitFor(async () => expect(await attempts()).toHaveLength(5), 5000);
  expect(await rows("SELECT count(DISTINCT job) AS jobs FROM kitchen_attempts")).toEqual([
    { jobs: 1 },
  ]);
  await vi.waitFor(async () => expect(await rows("SELECT * FROM jobs_failures")).toEqual([]));
});

it("does not repeat a job that its module refused", async () => {
  const kitchen = await ready();
  await call(kitchen, "weigh", "air", -1);
  await vi.waitFor(async () =>
    expect(await staff(kitchen, "list")).toMatchObject({
      failures: [{ name: "weigh", status: "failed", attempts: 1, error: "Cannot weigh air." }],
    }),
  );
  expect(await attempts()).toEqual([
    { attempt: 1, note: "air" },
    { attempt: 0, note: "air: Cannot weigh air." },
  ]);
});

it("sends a job later when the queue was unreachable after the commit", async () => {
  const offline = async () => {
    throw new Error("Queue unavailable");
  };
  const kitchen = await ready({ queue: { send: offline, sendBatch: offline } });
  await call(kitchen, "order", "stew");
  expect(await rows("SELECT id FROM kitchen_orders")).toEqual([{ id: "stew" }]);
  expect(await rows("SELECT name FROM jobs_saved ORDER BY name")).toEqual([
    { name: "notify" },
    { name: "tidy" },
  ]);

  const recovered = await openKitchen(bindings());
  await Effect.runPromise(recovered.tick());
  expect(await attempts()).toEqual([]);
  await env.DB.prepare("UPDATE jobs_saved SET due_at = '2020-01-01T00:00:00.000Z'").run();
  await Effect.runPromise(recovered.tick());
  await vi.waitFor(async () => expect(await attempts()).toEqual([{ attempt: 1, note: "stew" }]));
  expect(await rows("SELECT * FROM jobs_saved")).toEqual([]);
});

it("sends a job no earlier than the time it was saved for", async () => {
  const { kitchen, sent, prepare } = await noted();
  vi.setSystemTime("2027-03-06T09:00:00.000Z");
  await prepare({ order: "roast", at: "2027-03-06T18:00:00.000Z" });
  vi.setSystemTime("2027-03-06T17:59:00.000Z");
  await Effect.runPromise(kitchen.tick());
  expect(sent).toEqual([]);
  vi.setSystemTime("2027-03-06T18:00:00.000Z");
  await Effect.runPromise(kitchen.tick());
  await Effect.runPromise(kitchen.tick());
  expect(sent).toEqual([{ order: "roast", failures: 0 }]);
});

it("moves a waiting job to the time and payload it is saved with next", async () => {
  const { kitchen, sent, prepare } = await noted();
  vi.setSystemTime("2027-03-06T09:00:00.000Z");
  await prepare({ order: "roast", at: "2027-03-06T18:00:00.000Z", key: "table-1" });
  await prepare({ order: "stew", at: "2027-03-06T19:00:00.000Z", key: "table-1" });
  vi.setSystemTime("2027-03-06T18:00:00.000Z");
  await Effect.runPromise(kitchen.tick());
  expect(sent).toEqual([]);
  await prepare({ order: "soup", key: "table-1" });
  expect(sent).toEqual([{ order: "soup", failures: 0 }]);
  vi.setSystemTime("2027-03-06T19:00:00.000Z");
  await Effect.runPromise(kitchen.tick());
  expect(sent).toHaveLength(1);
});

it("keeps a waiting job's own time when an older copy is held for the next release", async () => {
  const { kitchen, sent, prepare } = await noted();
  vi.setSystemTime("2027-03-06T09:00:00.000Z");
  await prepare({ order: "roast", at: "2027-03-06T18:00:00.000Z", key: "table-1" });
  await Effect.runPromise(
    kitchen.hold({
      environment: "kitchen",
      id: '["kitchen","notify","table-1"]',
      module: "kitchen",
      name: "notify",
      payload: { order: "salad", failures: 0 },
    }),
  );
  await Effect.runPromise(kitchen.tick());
  expect(sent).toEqual([]);
  vi.setSystemTime("2027-03-06T18:00:00.000Z");
  await Effect.runPromise(kitchen.tick());
  expect(sent).toEqual([{ order: "roast", failures: 0 }]);
});

it.each([
  ["in order", ["roast", "stew"]],
  ["the wrong way round", ["stew", "roast"]],
])("keeps the later of two saves that are both held, delivered %s", async (_, delivered) => {
  const { kitchen, sent, messages, prepare } = await noted();
  await prepare({ order: "roast", key: "table-1" });
  // The database counts in milliseconds.
  await scheduler.wait(5);
  await prepare({ order: "stew", key: "table-1" });
  const [roast, stew] = messages.splice(0);
  assert(roast && stew);
  for (const order of delivered)
    await Effect.runPromise(kitchen.hold(order === "roast" ? roast : stew));
  sent.length = 0;
  await Effect.runPromise(kitchen.tick());
  expect(sent).toEqual([{ order: "stew", failures: 0 }]);
});

it("leaves another request's unsent jobs to the sweep", async () => {
  const sent: string[] = [];
  const offline = async () => {
    throw new Error("Queue unavailable");
  };
  await call(await ready({ queue: { send: offline, sendBatch: offline } }), "order", "stew");
  const next = await openKitchen(
    bindings({
      send: offline,
      async sendBatch(messages) {
        sent.push(...messages.map(({ body }) => JSON.stringify(body.payload)));
      },
    }),
  );
  await call(next, "order", "soup");
  expect(sent.toSorted()).toEqual(["null", '{"order":"soup","failures":0}'].toSorted());
  expect(await rows("SELECT name FROM jobs_saved ORDER BY name")).toEqual([
    { name: "notify" },
    { name: "tidy" },
  ]);
});

/** The kitchen, with a queue that only notes the orders it receives. */
async function noted() {
  const messages: JobMessage[] = [];
  const sent: Json[] = [];
  const kitchen = await ready({
    closing: null,
    queue: {
      async send() {},
      async sendBatch(batch) {
        messages.push(...batch.map(({ body }) => body));
        sent.push(...batch.map(({ body }) => body.payload));
      },
    },
  });
  async function prepare(input: { order: string; at?: string; key?: string }) {
    const context = createExecutionContext();
    await Effect.runPromise(
      kitchen.invoke(
        { module: "kitchen", operation: "prepare", input },
        { waitUntil: (work) => context.waitUntil(work), callSite: null },
      ),
    );
    await waitOnExecutionContext(context);
  }
  return { kitchen, sent, messages, prepare };
}

async function dueAt(time: string) {
  await env.DB.prepare("UPDATE jobs_schedules SET next_at = ?").bind(time).run();
}

it("runs a missed schedule once for the time it missed, however many checks overlap", async () => {
  const kitchen = await ready();
  await dueAt("2026-07-01T21:00:00.000Z");
  await Promise.all([Effect.runPromise(kitchen.tick()), Effect.runPromise(kitchen.tick())]);
  await vi.waitFor(async () =>
    expect(new Set((await attempts()).map(({ note }) => note))).toEqual(
      new Set(["2026-07-01T21:00:00.000Z on time"]),
    ),
  );
  expect(await rows("SELECT count(DISTINCT job) AS jobs FROM kitchen_attempts")).toEqual([
    { jobs: 1 },
  ]);
  const [schedule] = await rows("SELECT next_at, last_at FROM jobs_schedules");
  expect(schedule?.last_at).toBe("2026-07-01T21:00:00.000Z");
  expect(Date.parse(String(schedule?.next_at))).toBeGreaterThan(Date.now());
});

it("keeps previews quiet until someone runs a schedule by hand", async () => {
  const kitchen = await ready({ preview: true });
  expect(await staff(kitchen, "list")).toMatchObject({
    schedules: [{ module: "kitchen", name: "close", nextAt: null }],
  });
  await Effect.runPromise(kitchen.tick());
  const id = crypto.randomUUID();
  const run = (name: string) => staff(kitchen, "run", { module: "kitchen", name, id });
  expect(await run("open")).toEqual({ started: false });
  expect(await run("close")).toEqual({ started: true });
  // A repeat after a lost reply carries the same ID, so the handler can recognise it.
  expect(await run("close")).toEqual({ started: true });
  await vi.waitFor(async () => expect(await attempts()).toHaveLength(2));
  expect(await attempts()).toMatchObject([
    { note: expect.stringContaining("by hand") },
    { note: expect.stringContaining("by hand") },
  ]);
  expect(await rows("SELECT DISTINCT job FROM kitchen_attempts")).toEqual([{ job: id }]);
});

it("runs a schedule by the clock in a preview when its module asks for it", async () => {
  const kitchen = await ready({ preview: true, closesInPreviews: true });
  await dueAt("2026-07-01T21:00:00.000Z");
  await Effect.runPromise(kitchen.tick());
  await vi.waitFor(async () =>
    expect(await attempts()).toMatchObject([{ note: "2026-07-01T21:00:00.000Z on time" }]),
  );
  expect(await staff(kitchen, "list")).toMatchObject({
    schedules: [{ name: "close", nextAt: expect.any(String), lastAt: "2026-07-01T21:00:00.000Z" }],
  });
});

const past = "2026-07-01T21:00:00.000Z";

it("starts a new schedule at its next time, never at one before it existed", async () => {
  vi.setSystemTime("2026-07-01T21:00:30.000Z");
  const kitchen = await ready();
  expect(await staff(kitchen, "list")).toMatchObject({
    schedules: [{ name: "close", nextAt: "2026-07-02T21:00:00.000Z", lastAt: null }],
  });
  await Effect.runPromise(kitchen.tick());
  expect(await rows("SELECT * FROM jobs_saved")).toEqual([]);
  expect(await attempts()).toEqual([]);
});

it("follows the live release when it changes a schedule, without running the old time", async () => {
  vi.setSystemTime("2026-07-02T08:00:00.000Z");
  await ready();
  await dueAt(past);
  const earlier = await openKitchen(bindings(), { closing: "0 18 * * *" });
  await Effect.runPromise(earlier.tick());
  expect(await staff(earlier, "list")).toMatchObject({
    schedules: [{ cron: "0 18 * * *", nextAt: "2026-07-02T17:00:00.000Z" }],
  });
  expect(await rows("SELECT * FROM jobs_saved")).toEqual([]);
  expect(await attempts()).toEqual([]);
});

it("stops a schedule the live release no longer has", async () => {
  await ready();
  await dueAt(past);
  const closed = await openKitchen(bindings(), { closing: null });
  await Effect.runPromise(closed.tick());
  expect(await staff(closed, "list")).toMatchObject({ schedules: [] });
  const id = crypto.randomUUID();
  expect(await staff(closed, "run", { module: "kitchen", name: "close", id })).toEqual({
    started: false,
  });
  expect(await rows("SELECT * FROM jobs_schedules")).toEqual([]);
  expect(await rows("SELECT * FROM jobs_saved")).toEqual([]);
  expect(await attempts()).toEqual([]);
});

it.each(["0 22 31 2 *", "every evening"])(
  "refuses a module whose schedule can never run: %s",
  async (closing) => {
    await expect(openKitchen(bindings(), { closing })).rejects.toMatchObject({
      _tag: "InvalidRelease",
      message: expect.stringMatching(/kitchen.*cron/su),
    });
  },
);

it("keeps jobs with the same key apart, whichever module or job they belong to", async () => {
  const shop = (name: string) =>
    defineModule({
      name,
      options: Schema.Struct({}),
      make: Effect.fnUntraced(function* () {
        const { batch } = yield* Database;
        const jobs = yield* Jobs;
        const receipt = defineJob("receipt", Schema.String);
        const ledger = defineJob("ledger", Schema.String);
        return {
          site: {
            sell: operation(
              Schema.String,
              Schema.Null,
              Effect.fnUntraced(function* (order) {
                yield* batch([
                  yield* jobs.save(receipt, order, { key: order }),
                  yield* jobs.save(ledger, order, { key: order }),
                ]);
                return null;
              }),
            ),
          },
        };
      }),
    });
  const offline = async () => {
    throw new Error("Queue unavailable");
  };
  const release = await Effect.runPromise(
    openRelease({
      db: env.DB,
      files: env.FILES,
      limiter: env.LIMITER,
      images: env.IMAGES,
      moduleSecret: "one long secret for each environment",
      secrets: {},
      queue: { send: offline, sendBatch: offline },
      environment: {
        id: "walks",
        siteOrigin: "",
        publicUrl: "https://staff.example/",
        mode: "live",
        preview: false,
        release: null,
      },
      site: { handlers: [], schedules: [] },
      modules: ["cafe", "kiosk"].map((name) => ({ module: shop(name), options: {} })),
    }),
  );
  await Effect.runPromise(release.prepare({ hides: false }));
  const sell = async (module: string) => {
    const context = createExecutionContext();
    const visit = {
      waitUntil: (work: Promise<unknown>) => context.waitUntil(work),
      callSite: null,
    };
    await Effect.runPromise(release.invoke({ module, operation: "sell", input: "order-1" }, visit));
    await waitOnExecutionContext(context);
  };
  await sell("cafe");
  await sell("kiosk");
  await sell("kiosk");
  const saved = "SELECT module, name FROM jobs_saved ORDER BY module, name";
  expect(await rows(saved)).toEqual([
    { module: "cafe", name: "ledger" },
    { module: "cafe", name: "receipt" },
    { module: "kiosk", name: "ledger" },
    { module: "kiosk", name: "receipt" },
  ]);
});

it.each(["failed", "retrying"])(
  "keeps the newest payload when a job with a key is saved again while it is %s",
  async (status) => {
    let broken = true;
    const received: string[] = [];
    const Total = defineJob("total", Schema.String);
    const till = defineModule({
      name: "till",
      options: Schema.Struct({}),
      make: Effect.fnUntraced(function* () {
        const { batch } = yield* Database;
        const jobs = yield* Jobs;
        return {
          site: {
            close: operation(
              Schema.String,
              Schema.Null,
              Effect.fnUntraced(function* (total) {
                yield* batch([yield* jobs.save(Total, total, { key: "monday" })]);
                return null;
              }),
            ),
          },
          jobs: [
            handleJob(Total, ({ payload }) => {
              const message = "The bank is closed.";
              if (broken)
                return Effect.fail(
                  status === "failed" ? new JobRefused({ message }) : new Error(message),
                );
              return Effect.sync(() => void received.push(payload));
            }),
          ],
        };
      }),
    });
    const queued: JobMessage[] = [];
    const release = await Effect.runPromise(
      openRelease({
        db: env.DB,
        files: env.FILES,
        limiter: env.LIMITER,
        images: env.IMAGES,
        moduleSecret: "one long secret for each environment",
        secrets: {},
        queue: {
          send: async (body) => void queued.push(body),
          sendBatch: async (messages) => void queued.push(...messages.map(({ body }) => body)),
        },
        environment: {
          id: "shop",
          siteOrigin: "",
          publicUrl: "https://staff.example/",
          mode: "live",
          preview: false,
          release: null,
        },
        site: { handlers: [], schedules: [] },
        modules: [{ module: till, options: {} }],
      }),
    );
    await Effect.runPromise(release.prepare({ hides: false }));
    const close = async (total: string) => {
      const work: Promise<unknown>[] = [];
      const visit = { waitUntil: (task: Promise<unknown>) => void work.push(task), callSite: null };
      await Effect.runPromise(
        release.invoke({ module: "till", operation: "close", input: total }, visit),
      );
      await Promise.all(work);
    };
    const deliver = (messages: JobMessage[], attempts = 1, dead = false) =>
      Promise.all(
        messages.map((body) =>
          Effect.runPromise(
            release.deliver({ body, attempts, dead }, { waitUntil: () => {}, callSite: null }),
          ),
        ),
      );
    await close("10");
    const earlier = queued.splice(0);
    await deliver(earlier);
    await close("12");
    await deliver(queued.splice(0));
    if (status === "retrying") {
      await deliver(earlier, 2);
      await deliver(earlier, 1, true);
    }
    const failures = await rows("SELECT id, status, payload FROM jobs_failures");
    expect(failures).toMatchObject([{ status: "failed", payload: '"12"' }]);

    broken = false;
    const found = release.findStaffOperation("/api/jobs/retry");
    if (!found?.run) throw new Error("Unknown operation.");
    await Effect.runPromise(
      release.runStaff(found.run({ id: String(failures[0]?.id) }), {
        waitUntil: () => {},
        callSite: null,
        staff: { id: "chef", email: null, owner: true, permissions: [] },
      }),
    );
    await deliver(queued);
    expect(received).toEqual(["12"]);
    expect(await rows("SELECT * FROM jobs_failures")).toEqual([]);
  },
);

it.each(["12", "10"])(
  "sends a job again when it is saved while its last copy is on the way, with total %s",
  async (later) => {
    vi.setSystemTime("2027-03-06T18:00:00.000Z");
    const Total = defineJob("total", Schema.String);
    const till = defineModule({
      name: "till",
      options: Schema.Struct({}),
      make: Effect.fnUntraced(function* () {
        const { batch } = yield* Database;
        const jobs = yield* Jobs;
        return {
          site: {
            close: operation(
              Schema.String,
              Schema.Null,
              Effect.fnUntraced(function* (total) {
                yield* batch([yield* jobs.save(Total, total, { key: "monday" })]);
                return null;
              }),
            ),
          },
        };
      }),
    });
    const accepted: Json[] = [];
    const sends = [
      // The first copy may already have run by the time the second save commits.
      () => close(later),
      () => Promise.reject(new Error("Queue unavailable")),
    ];
    const release = await Effect.runPromise(
      openRelease({
        db: env.DB,
        files: env.FILES,
        limiter: env.LIMITER,
        images: env.IMAGES,
        moduleSecret: "one long secret for each environment",
        secrets: {},
        queue: {
          async send() {},
          async sendBatch(messages) {
            await sends.shift()?.();
            accepted.push(...messages.map(({ body }) => body.payload));
          },
        },
        environment: {
          id: "shop",
          siteOrigin: "",
          publicUrl: "https://staff.example/",
          mode: "live",
          preview: false,
          release: null,
        },
        site: { handlers: [], schedules: [] },
        modules: [{ module: till, options: {} }],
      }),
    );
    await Effect.runPromise(release.prepare({ hides: false }));
    const close = async (total: string) => {
      const work: Promise<unknown>[] = [];
      const visit = { waitUntil: (task: Promise<unknown>) => void work.push(task), callSite: null };
      await Effect.runPromise(
        release.invoke({ module: "till", operation: "close", input: total }, visit),
      );
      await Promise.all(work);
    };
    await close("10");
    expect(accepted).toEqual(["10"]);
    vi.setSystemTime("2027-03-06T18:01:00.000Z");
    await Effect.runPromise(release.tick());
    expect(accepted).toEqual(["10", later]);
    expect(await rows("SELECT * FROM jobs_saved")).toEqual([]);
  },
);
