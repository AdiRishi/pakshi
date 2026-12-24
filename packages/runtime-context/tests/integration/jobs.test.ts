import type { Json } from "@pakshi/runtime";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { afterEach, expect, it, vi } from "vitest";

import type { JobQueue } from "../../src/index.ts";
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
}: { queue?: JobQueue; preview?: boolean; closing?: null } = {}) {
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

it("tells the module that a job it refused will not be repeated, and runs it again on request", async () => {
  const kitchen = await ready();
  await call(kitchen, "weigh", "air", -1);
  await vi.waitFor(async () =>
    expect(await attempts()).toEqual([
      { attempt: 1, note: "air" },
      { attempt: 0, note: "air: Cannot weigh air." },
    ]),
  );
  const [{ id } = { id: "" }] = await rows("SELECT id FROM jobs_failures");
  await env.DB.prepare(
    "UPDATE jobs_failures SET payload = json_set(payload, '$.failures', 0)",
  ).run();
  await Effect.runPromise(
    kitchen.invoke(
      { module: "kitchen", operation: "again", input: String(id) },
      { waitUntil: () => {}, callSite: null },
    ),
  );
  await vi.waitFor(async () => expect(await attempts()).toHaveLength(3));
  await vi.waitFor(async () => expect(await rows("SELECT * FROM jobs_failures")).toEqual([]));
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

/** The kitchen, with a queue that only notes the orders it receives. */
async function noted(during = async () => {}) {
  const sent: Json[] = [];
  const kitchen = await ready({
    closing: null,
    queue: {
      async send() {},
      async sendBatch(batch) {
        await during();
        sent.push(...batch.map(({ body }) => body.payload));
      },
    },
  });
  async function prepare(input: { order: string; at?: string; key: string }) {
    const context = createExecutionContext();
    await Effect.runPromise(
      kitchen.invoke(
        { module: "kitchen", operation: "prepare", input },
        { waitUntil: (work) => context.waitUntil(work), callSite: null },
      ),
    );
    await waitOnExecutionContext(context);
  }
  return { kitchen, sent, prepare };
}

it("sends a waiting job once, at the time and with the payload it was saved with last", async () => {
  const { kitchen, sent, prepare } = await noted();
  vi.setSystemTime("2027-03-06T09:00:00.000Z");
  await prepare({ order: "roast", at: "2027-03-06T18:00:00.000Z", key: "table-1" });
  await prepare({ order: "stew", at: "2027-03-06T19:00:00.000Z", key: "table-1" });
  vi.setSystemTime("2027-03-06T18:59:00.000Z");
  await Effect.runPromise(kitchen.tick());
  expect(sent).toEqual([]);
  vi.setSystemTime("2027-03-06T19:00:00.000Z");
  await Effect.runPromise(kitchen.tick());
  await Effect.runPromise(kitchen.tick());
  expect(sent).toEqual([{ order: "stew", failures: 0 }]);
});

it("does not lose a job that is saved again while its last copy is on the way", async () => {
  vi.setSystemTime("2027-03-06T18:00:00.000Z");
  const during = [
    () => prepare({ order: "stew", key: "table-1" }),
    () => Promise.reject(new Error("Queue unavailable")),
  ];
  const { kitchen, sent, prepare } = await noted(async () => during.shift()?.());
  await prepare({ order: "roast", key: "table-1" });
  vi.setSystemTime("2027-03-06T18:01:00.000Z");
  await Effect.runPromise(kitchen.tick());
  expect(sent).toEqual([
    { order: "roast", failures: 0 },
    { order: "stew", failures: 0 },
  ]);
});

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

it("keeps a preview quiet until someone runs a schedule by hand", async () => {
  const kitchen = await ready({ preview: true });
  expect(await staff(kitchen, "list")).toMatchObject({
    schedules: [{ module: "kitchen", name: "close", nextAt: null }],
  });
  await Effect.runPromise(kitchen.tick());
  expect(await rows("SELECT * FROM jobs_saved")).toEqual([]);
  const run = { module: "kitchen", name: "close", id: crypto.randomUUID() };
  expect(await staff(kitchen, "run", run)).toEqual({ started: true });
  await vi.waitFor(async () =>
    expect(await attempts()).toMatchObject([{ note: expect.stringContaining("by hand") }]),
  );
});

it("follows the live release when it moves or drops a schedule, without running the old time", async () => {
  vi.setSystemTime("2026-07-02T08:00:00.000Z");
  await ready();
  await dueAt("2026-07-01T21:00:00.000Z");
  const earlier = await openKitchen(bindings(), { closing: "0 18 * * *" });
  await Effect.runPromise(earlier.tick());
  expect(await staff(earlier, "list")).toMatchObject({
    schedules: [{ cron: "0 18 * * *", nextAt: "2026-07-02T17:00:00.000Z" }],
  });

  await dueAt("2026-07-01T21:00:00.000Z");
  const closed = await openKitchen(bindings(), { closing: null });
  await Effect.runPromise(closed.tick());
  expect(await staff(closed, "list")).toMatchObject({ schedules: [] });
  expect(await rows("SELECT * FROM jobs_saved")).toEqual([]);
  expect(await attempts()).toEqual([]);
});
