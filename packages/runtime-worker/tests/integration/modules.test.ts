import {
  Database,
  defineJob,
  defineModule,
  Environment,
  handleJob,
  InvalidRelease,
  Jobs,
  operation,
  Site,
  staffOperation,
  staffRequest,
  type Json,
} from "@pakshi/runtime";
import type { SiteCall } from "@repo/protocol";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { sql } from "drizzle-orm";
import { Effect, Schema } from "effect";
import { assert, beforeAll, expect, it } from "vitest";
import { z } from "zod";

import Runtime, { install, SiteApi } from "../../src/index.ts";
import { memoryQueue, setUp, siteClient } from "../client.ts";

const Announce = defineJob("announce", Schema.Struct({ walk: Schema.String }));

const booking = defineModule({
  name: "booking",
  options: Schema.Struct({ places: Schema.Int }),
  permissions: { manage: { label: "Manage bookings" } },
  migrations: [["CREATE TABLE booking_seats (guest TEXT PRIMARY KEY) STRICT"]],
  make: Effect.fnUntraced(function* ({ places }) {
    const { db, run, batch } = yield* Database;
    const jobs = yield* Jobs;
    const site = yield* Site;
    const { siteOrigin } = yield* Environment;
    return {
      site: {
        address: operation(Schema.Null, Schema.String, () => Effect.succeed(siteOrigin)),
        places: operation(Schema.Null, Schema.Int, () => Effect.succeed(places)),
        reserve: operation(
          Schema.Struct({ guest: Schema.String, walk: Schema.String }),
          Schema.Null,
          Effect.fnUntraced(function* ({ guest, walk }) {
            const announce = yield* jobs.save(Announce, { walk });
            yield* batch([
              db.run(sql`INSERT INTO booking_seats (guest) VALUES (${guest})`),
              announce,
            ]);
            return null;
          }),
        ),
      },
      staff: {
        cancel: staffOperation({
          permission: "manage",
          input: Schema.Struct({ guest: Schema.String }),
          output: Schema.Struct({ cancelled: Schema.Boolean }),
          run: ({ guest }) =>
            run(db.all(sql`DELETE FROM booking_seats WHERE guest = ${guest} RETURNING guest`)).pipe(
              Effect.map((rows) => ({ cancelled: rows.length === 1 })),
            ),
        }),
      },
      staffHttp: {
        ticket: staffRequest({
          permission: "manage",
          run: (request) => {
            const guest = new URL(request.url).searchParams.get("guest");
            const headers = {
              "Content-Type": "text/html",
              "Content-Security-Policy": "default-src 'none'",
            };
            return Effect.succeed(new Response(`<h1>${guest}</h1>`, { headers }));
          },
        }),
        map: staffRequest({
          permission: "manage",
          run: () => Effect.succeed(Response.redirect("https://maps.example/harbour")),
        }),
      },
      webhooks: {
        weather: (request) =>
          Effect.promise(async () => new Response("Received " + (await request.text()))),
      },
      jobs: [handleJob(Announce, ({ payload }) => Effect.asVoid(site.call("event:walk", payload)))],
      prepare: () =>
        places > 0
          ? Effect.succeed(Effect.void)
          : Effect.fail(new InvalidRelease({ message: "booking.places must be above zero." })),
    };
  }),
});

/** Installed for an earlier release that no longer selects it. */
const archive = defineModule({
  name: "archive",
  options: Schema.Struct({}),
  migrations: [["CREATE TABLE archive_walks (name TEXT PRIMARY KEY) STRICT"]],
  make: () => Effect.succeed({}),
});

const repairs = defineModule({
  name: "repairs",
  options: Schema.Struct({}),
  migrations: [["CREATE TABLE repairs_open (ticket TEXT PRIMARY KEY) STRICT"]],
  unfinished: "SELECT ticket FROM repairs_open",
  make: () => Effect.succeed({}),
});

beforeAll(() => {
  install(booking);
  install(archive);
  install(repairs);
});

const config = (places: number, id = "booking") => ({
  modules: [{ id, runtime: "@walks/booking", options: { places } }],
  site: { handlers: ["event:walk"], schedules: [] },
});

async function start(standalone = true) {
  const calls: SiteCall[] = [];
  const outage = { active: false };
  const jobs = memoryQueue();
  const bindings = {
    DB: env.DB,
    FILES: env.FILES,
    LIMITER: env.LIMITER,
    IMAGES: env.IMAGES,
    MODULE_SECRET: "one long secret for each environment",
    JOBS: jobs.queue,
    CONFIG: config(8),
    RUN_ID: "walks",
    MODE: "simulated",
    STAFF_TOKEN: "private",
    ...(standalone && {
      STAFF_PROJECT: "walks",
      STAFF_ORIGIN: "https://staff.example",
      STAFF_SECRET: crypto.randomUUID(),
    }),
    SITE: {
      async pakshi(call: SiteCall) {
        if (outage.active) throw new Error("The site is down.");
        calls.push(call);
        return null;
      },
    },
  };
  const context = createExecutionContext();
  const runtime = new Runtime(context, bindings);
  const visits: ExecutionContext[] = [];
  function site(schema?: string) {
    const visit = Object.assign(createExecutionContext(), { props: { schema } });
    visits.push(visit);
    return siteClient(new SiteApi(visit, bindings));
  }
  /** Waits for the work that requests left for after their reply. */
  const settle = () => Promise.all(visits.map((visit) => waitOnExecutionContext(visit)));
  function staff(path: string, input: Json = {}, permissions?: string[]) {
    return runtime.fetch(
      new Request("https://staff.example" + path, {
        method: "POST",
        body: JSON.stringify(input),
        headers: {
          Authorization: "Bearer private",
          ...(permissions && {
            "X-Pakshi-Staff": "sam",
            "X-Pakshi-Permissions": JSON.stringify(permissions),
          }),
        },
      }),
    );
  }
  await setUp(runtime, bindings);
  const seats = async () => (await env.DB.prepare("SELECT guest FROM booking_seats").all()).results;
  async function begin(places: number) {
    const prepared = await staff("/schema/prepare", config(places));
    const next = { version: "spring", deployment: 1, revision: await prepared.text() };
    assert((await staff("/schema/begin", next)).ok);
    return async () => assert((await staff("/schema/confirm", next)).ok);
  }
  const failures = async () => {
    const report = z.object({
      failures: z.array(z.object({ id: z.string(), status: z.string() })),
    });
    return report.parse(await (await staff("/api/jobs/list")).json()).failures;
  };
  return {
    runtime,
    context,
    bindings,
    site,
    staff,
    seats,
    calls,
    jobs,
    outage,
    begin,
    failures,
    settle,
  };
}

it("lets staff run a module's operation only with the permission it declares", async () => {
  const { runtime, site, staff, seats } = await start(false);
  await site().invoke("booking", "reserve", { guest: "Mina", walk: "harbour" });
  const cancel = { guest: "Mina" };
  expect((await staff("/api/booking/cancel", cancel, ["content.edit"])).status).toBe(403);
  expect(await seats()).toEqual([{ guest: "Mina" }]);
  const invalid = await staff("/api/booking/cancel", { name: "Mina" }, ["booking.manage"]);
  expect(invalid.status).toBe(400);
  expect(await invalid.text()).toBe("name: Unknown property. Accepted: guest.\nguest: Missing key");
  const allowed = await staff("/api/booking/cancel", cancel, ["booking.manage"]);
  expect(await allowed.json()).toEqual({ cancelled: true });
  expect(await seats()).toEqual([]);
  // The operator's own token can do everything a staff owner can.
  expect(await (await staff("/api/booking/cancel", cancel)).json()).toEqual({ cancelled: false });
  expect((await staff("/api/booking/reserve", cancel)).status).toBe(404);
  const headers = { Authorization: "Bearer private" };
  const empty = await runtime.fetch(
    new Request("https://staff.example/api/booking/cancel", { method: "POST", headers }),
  );
  expect(empty.status).toBe(400);
  expect(await empty.text()).toBe("Send the operation's input as JSON.");
  const visitor = new Request("https://staff.example/api/booking/cancel", { method: "POST" });
  expect((await runtime.fetch(visitor)).status).toBe(401);
});

it("migrates every module it contains, because an earlier release can still use one", async () => {
  await start();
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_schema WHERE name IN ('archive_walks', 'booking_seats') ORDER BY name",
  ).all();
  expect(results).toEqual([{ name: "archive_walks" }, { name: "booking_seats" }]);
});

it("refuses a request that is meant for another version before doing anything with it", async () => {
  const { bindings } = await start();
  const runtime = new Runtime(createExecutionContext(), {
    ...bindings,
    PAKSHI_VERSION: { id: "live", tag: "", timestamp: "" },
  });
  const ask = (version: string) =>
    runtime.fetch(
      new Request("https://staff.example/modules", {
        headers: { Authorization: "Bearer private", "X-Pakshi-Version": version },
      }),
    );
  expect((await ask("next")).status).toBe(409);
  expect((await ask("live")).status).toBe(200);
});

it("gives modules the main address that the operator chose", async () => {
  const { site, begin } = await start();
  await (
    await begin(8)
  )();
  const { release } = await env.DB.prepare("SELECT release FROM runtime_deployments")
    .first<{
      release: string;
    }>()
    .then((row) => row ?? assert.fail());
  await env.DB.batch([
    env.DB.prepare("INSERT INTO runtime_addresses VALUES ('https://walks.team.workers.dev', 0)"),
    env.DB.prepare("INSERT INTO runtime_addresses VALUES ('https://walks.example', 1)"),
  ]);
  expect(await site(release).invoke("booking", "address", null)).toBe("https://walks.example");
});

it("never lets a page from a module run scripts with the staff session", async () => {
  const { staff } = await start(false);
  const page = await staff("/api/booking/ticket?guest=<script>alert(1)</script>");
  expect(await page.text()).toContain("<script>");
  expect(page.headers.get("Content-Security-Policy")).toBe("default-src 'none', sandbox");
  expect(page.headers.get("X-Content-Type-Options")).toBe("nosniff");
});

it("returns a response whose headers the module could not change, such as a redirect", async () => {
  const { runtime } = await start(false);
  const response = await runtime.fetch(
    new Request("https://staff.example/api/booking/map", {
      headers: { Authorization: "Bearer private" },
      redirect: "manual",
    }),
  );
  expect(response.status).toBe(302);
  expect(response.headers.get("Location")).toBe("https://maps.example/harbour");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});

it("keeps each site build on the options of its own release", async () => {
  const { site, staff } = await start();
  const prepared = await staff("/schema/prepare", config(12));
  assert(prepared.ok);
  const larger = site(await prepared.text());
  expect(await larger.invoke("booking", "places", null)).toBe(12);
  expect(await site().invoke("booking", "places", null)).toBe(8);
});

it("refuses a release whose settings or modules this Runtime cannot run", async () => {
  const { staff } = await start();
  const closed = await staff("/schema/prepare", config(0));
  expect(closed.status).toBe(400);
  expect(await closed.text()).toBe("booking.places must be above zero.");
  const unknown = await staff("/schema/prepare", config(8, "tickets"));
  expect(unknown.status).toBe(400);
  expect(await unknown.text()).toContain("tickets");
});

it("holds a job while a release is switching, then gives it to the site", async () => {
  const { runtime, site, calls, jobs, begin, failures, settle } = await start();
  await site().invoke("booking", "reserve", { guest: "Mina", walk: "harbour" });
  await settle();
  const confirm = await begin(12);
  await jobs.deliver(runtime);
  await runtime.drain();
  expect(calls).toEqual([]);
  expect(jobs.waiting()).toBe(0);
  await confirm();
  expect(await failures()).toEqual([]);
  await runtime.drain();
  await jobs.deliver(runtime);
  expect(calls).toMatchObject([{ handler: "event:walk", input: { walk: "harbour" } }]);
  await runtime.drain();
  expect(jobs.waiting()).toBe(0);
});

it("keeps a job that is held before the request that sent it has finished", async () => {
  const { runtime, site, calls, jobs, begin, settle } = await start();
  const confirm = await begin(12);
  const sendBatch = jobs.queue.sendBatch.bind(jobs.queue);
  jobs.queue.sendBatch = async (messages) => {
    await sendBatch(messages);
    await jobs.deliver(runtime);
  };
  await site().invoke("booking", "reserve", { guest: "Mina", walk: "harbour" });
  await settle();
  jobs.queue.sendBatch = sendBatch;
  await confirm();
  await env.DB.prepare("UPDATE jobs_saved SET due_at = '2020-01-01T00:00:00.000Z'").run();
  await runtime.drain();
  await jobs.deliver(runtime);
  expect(calls).toMatchObject([{ handler: "event:walk", input: { walk: "harbour" } }]);
});

it("records a job that failed for good while a release is switching", async () => {
  const { runtime, site, staff, calls, jobs, outage, begin, failures, settle } = await start();
  outage.active = true;
  await site().invoke("booking", "reserve", { guest: "Mina", walk: "harbour" });
  await settle();
  // The queue makes 11 attempts before it gives up on a job.
  for (let attempt = 1; attempt <= 11; attempt++) await jobs.deliver(runtime);
  const confirm = await begin(12);
  await jobs.deliver(runtime);
  expect(jobs.waiting()).toBe(0);
  await confirm();
  outage.active = false;
  const [failure] = await failures();
  expect(failure).toMatchObject({ status: "failed" });
  assert((await staff("/api/jobs/retry", { id: failure?.id ?? "" })).ok);
  await jobs.deliver(runtime);
  expect(calls).toMatchObject([{ handler: "event:walk", input: { walk: "harbour" } }]);
  expect(await failures()).toEqual([]);
});

it("waits before each retry when the database cannot say which release is live", async () => {
  const { context, bindings } = await start();
  const prepare = (): never => {
    throw new Error("D1 is unavailable.");
  };
  const runtime = new Runtime(context, {
    ...bindings,
    DB: Object.assign(Object.create(env.DB), { prepare }),
  });
  const delays: (number | undefined)[] = [];
  const message = (attempts: number) => ({
    body: { environment: "walks", id: "1", module: "booking", name: "announce", payload: null },
    attempts,
    ack() {},
    retry: (options?: QueueRetryOptions) => void delays.push(options?.delaySeconds),
  });
  const batch = { queue: "jobs", messages: [message(1), message(3)] };
  await runtime.queue(Object.assign(Object.create(null), batch));
  expect(delays).toEqual([20, 80]);
});

it("keeps every job when a local restart loses its queue", async () => {
  const { runtime, context, bindings, site, staff, calls, jobs, outage, failures, settle } =
    await start();
  outage.active = true;
  await site().invoke("booking", "reserve", { guest: "Mina", walk: "harbour" });
  await settle();
  await jobs.deliver(runtime);
  outage.active = false;
  assert((await staff("/initialize")).ok);
  expect(await failures()).toMatchObject([{ status: "retrying" }]);

  const lost = memoryQueue();
  const { STAFF_ORIGIN: _, ...settings } = bindings;
  const here = { ...settings, STAFF_PROJECT: "local", JOBS: lost.queue };
  const checked = new Runtime(context, { ...here, CANDIDATE: "true" });
  const initialize = new Request("http://127.0.0.1/initialize", {
    method: "POST",
    headers: { authorization: `Bearer ${settings.STAFF_TOKEN}` },
  });
  assert((await checked.fetch(initialize.clone())).ok);
  expect(await failures()).toMatchObject([{ status: "retrying" }]);

  const local = new Runtime(context, here);
  const call = async (path: string, input: Json = {}) => {
    const request = new Request("http://127.0.0.1" + path, {
      method: "POST",
      body: JSON.stringify(input),
      headers: { Authorization: "Bearer private" },
    });
    const response = await local.fetch(request);
    assert(response.ok);
    return response;
  };
  await call("/initialize");
  const [failure] = await failures();
  expect(failure).toMatchObject({ status: "failed" });
  expect(await (await call("/api/jobs/retry", { id: failure?.id ?? "" })).json()).toEqual({
    retried: true,
  });
  await lost.deliver(local);
  expect(calls).toMatchObject([{ handler: "event:walk", input: { walk: "harbour" } }]);

  // This job is still waiting when the Runtime starts again with an empty queue.
  const visit = Object.assign(createExecutionContext(), { props: {} });
  const visitor = siteClient(new SiteApi(visit, here));
  await visitor.invoke("booking", "reserve", { guest: "Ida", walk: "forest" });
  await waitOnExecutionContext(visit);
  expect(await failures()).toEqual([]);
  const next = memoryQueue();
  const restarted = new Runtime(context, { ...here, JOBS: next.queue });
  assert((await restarted.fetch(initialize.clone())).ok);
  await next.deliver(restarted);
  expect(calls).toMatchObject([{}, { handler: "event:walk", input: { walk: "forest" } }]);
  const jobsLeft = "SELECT count(*) AS total FROM jobs_failures";
  expect(await env.DB.prepare(jobsLeft).first("total")).toBe(0);
});

it("receives a webhook at the module's public address without a staff token", async () => {
  const { runtime } = await start();
  const send = (path: string) =>
    runtime.fetch(
      new Request("https://staff.example/webhooks/" + path, { method: "POST", body: "rain" }),
    );
  expect(await (await send("booking/weather")).text()).toBe("Received rain");
  expect((await send("booking/tides")).status).toBe(404);
});

it("refuses a release that drops a module with unfinished work", async () => {
  const { staff } = await start();
  await env.DB.prepare("INSERT INTO repairs_open VALUES ('R-7')").run();
  const refused = await staff("/schema/prepare", config(8));
  expect(refused.status).toBe(400);
  expect(await refused.text()).toBe("Keep repairs until its open work is finished: R-7.");
  await env.DB.prepare("DELETE FROM repairs_open").run();
  expect((await staff("/schema/prepare", config(8))).status).toBe(200);
});
