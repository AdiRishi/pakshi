import {
  Database,
  defineJob,
  defineModule,
  handleJob,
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

import Runtime, { install, SiteApi } from "../../src/index.ts";
import { memoryQueue, setUp, siteClient } from "../client.ts";

const Announce = defineJob("announce", Schema.Struct({ walk: Schema.String }));

const booking = defineModule({
  name: "booking",
  options: Schema.Struct({ places: Schema.Int }),
  permissions: { manage: { label: "Manage bookings" } },
  migrations: [["CREATE TABLE booking_seats (guest TEXT PRIMARY KEY) STRICT"]],
  make: Effect.fnUntraced(function* () {
    const { db, run, batch } = yield* Database;
    const jobs = yield* Jobs;
    const site = yield* Site;
    return {
      site: {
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
      },
      webhooks: {
        weather: (request) =>
          Effect.promise(
            async () => new Response(`${await request.text()} ${request.headers.get("Cookie")}`),
          ),
      },
      jobs: [handleJob(Announce, ({ payload }) => Effect.asVoid(site.call("event:walk", payload)))],
    };
  }),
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
  install(repairs);
});

const config = (places: number) => ({
  modules: [{ id: "booking", runtime: "@walks/booking", options: { places } }],
  site: { handlers: ["event:walk"], schedules: [] },
});

async function start(standalone = true) {
  const calls: SiteCall[] = [];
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
        calls.push(call);
        return null;
      },
    },
  };
  const context = createExecutionContext();
  const runtime = new Runtime(context, bindings);
  const visit = createExecutionContext();
  const site = siteClient(new SiteApi(visit, bindings));
  /** Reserves a seat and waits for the work that this leaves for after the reply. */
  async function reserve(guest: string) {
    await site.invoke("booking", "reserve", { guest, walk: "harbour" });
    await waitOnExecutionContext(visit);
  }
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
  /** Starts a deployment and returns what confirms it. */
  async function begin() {
    const prepared = await staff("/schema/prepare", config(12));
    const next = { version: "spring", deployment: 1, revision: await prepared.text() };
    assert((await staff("/schema/begin", next)).ok);
    return async () => assert((await staff("/schema/confirm", next)).ok);
  }
  return { runtime, bindings, reserve, staff, seats, calls, jobs, begin };
}

it("lets staff run a module's operation only with the permission it declares", async () => {
  const { reserve, staff, seats } = await start(false);
  await reserve("Mina");
  const cancel = { guest: "Mina" };
  expect((await staff("/api/booking/cancel", cancel, ["content.edit"])).status).toBe(403);
  expect((await staff("/api/booking/reserve", cancel)).status).toBe(404);
  expect(await seats()).toEqual([{ guest: "Mina" }]);
  const allowed = await staff("/api/booking/cancel", cancel, ["booking.manage"]);
  expect(await allowed.json()).toEqual({ cancelled: true });
  expect(await seats()).toEqual([]);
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

it("never lets a module's page or webhook use the staff session", async () => {
  const { runtime, staff } = await start();
  const page = await staff("/api/booking/ticket?guest=<script>alert(1)</script>");
  expect(await page.text()).toContain("<script>");
  expect(page.headers.get("Content-Security-Policy")).toBe("default-src 'none', sandbox");

  const notice = await runtime.fetch(
    new Request("https://staff.example/webhooks/booking/weather", {
      method: "POST",
      headers: { Cookie: "staff=session" },
      body: "rain",
    }),
  );
  expect(await notice.text()).toBe("rain null");
  expect(notice.headers.get("Content-Security-Policy")).toContain("sandbox");
});

it("holds a job while a release is switching, then gives it to the site", async () => {
  const { runtime, reserve, calls, jobs, begin } = await start();
  await reserve("Mina");
  const confirm = await begin();
  await jobs.deliver(runtime);
  await runtime.drain();
  expect(calls).toEqual([]);
  expect(jobs.waiting()).toBe(0);
  await confirm();
  await runtime.drain();
  await jobs.deliver(runtime);
  expect(calls).toMatchObject([{ handler: "event:walk", input: { walk: "harbour" } }]);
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
