import { makeJobs, type JobsReport } from "@repo/jobs";
import type { JsonObject } from "@repo/protocol";
import {
  checkoutPaid,
  discountHooks,
  type InvokeJob,
  type JobInvocation,
} from "@repo/site-callbacks";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { assert, expect, it, vi } from "vitest";

import Runtime, { SiteApi } from "../../src/index.ts";

const weekly = {
  kind: "schedule",
  version: 1,
  name: "groups",
  timezone: "Europe/London",
  cron: "0 9 * * MON",
} as const;
const paid = { kind: "checkout.paid", version: 1 } as const;
const origin = "https://staff.example";
const credentials = { authorization: "Bearer private" };
const base = {
  DB: env.DB,
  MODE: "simulated",
  RUN_ID: "walks",
  CONFIG: { auth: { id: "auth" } },
  SITE_ORIGIN: "https://walks.example",
  SITE_AUTH_SECRET: crypto.randomUUID(),
  STAFF_TOKEN: "private",
} as const;

it("a discount hook accepts an explicit no-discount response but rejects a missing binding or invalid proposal", async () => {
  const callbacks = [
    { kind: "discount", variantId: "group" },
    { kind: "discount", variantId: "invalid" },
  ] as const;
  const hooks = discountHooks(callbacks, (input) => env.CALLBACK_SITE.discount(input));
  const input = {
    market: "UK",
    currency: "GBP",
    productId: "walk",
    unitPrice: 1000,
    customerId: "ada",
    quantity: 10,
    variantId: "group",
  };
  const { group, invalid } = hooks;
  assert(group && invalid);
  expect(await group(input)).toEqual({ percentOff: 15, label: "Partner" });
  expect(await group({ ...input, quantity: 9 })).toBeNull();
  await expect(invalid({ ...input, variantId: "invalid" })).rejects.toThrow(/invalid discount/iu);
  const missing = discountHooks(callbacks, undefined).group;
  assert(missing);
  await expect(missing(input)).rejects.toThrow(/unavailable/u);
});

function request(path: string, body?: JsonObject) {
  return new Request(origin + path, {
    headers: credentials,
    method: body === undefined ? "GET" : "POST",
    body: JSON.stringify(body) ?? null,
  });
}

async function start(job: InvokeJob) {
  const bindings = {
    ...base,
    STAFF_PROJECT: "walks",
    STAFF_ORIGIN: origin,
    STAFF_SECRET: crypto.randomUUID(),
    SITE: {
      job,
      async staffAction() {
        return { status: "forbidden" } as const;
      },
      async discount() {
        return null;
      },
    },
  };
  const runtime = new Runtime(createExecutionContext(), bindings);
  const staff = (path: string, body?: JsonObject) => runtime.fetch(request(path, body));
  const report = async (query = "") => (await staff("/jobs" + query)).json<JobsReport>();
  async function change(definition: JsonObject, deployment: number) {
    const prepared = await staff("/schema/prepare", definition);
    assert(prepared.ok);
    const plan = { deployment, revision: await prepared.text(), version: crypto.randomUUID() };
    assert((await staff("/schema/begin", plan)).ok);
    return () => staff("/schema/confirm", plan);
  }
  assert((await staff("/initialize", {})).ok);
  return { runtime, staff, report, change, site: new SiteApi(createExecutionContext(), bindings) };
}

it("removing the last handler pauses a saved payment and rollback recovers it in the same Runtime", async () => {
  const delivered: JobInvocation[] = [];
  const { runtime, change, report, staff, site } = await start(async (input) => {
    delivered.push(input);
  });
  const modules = async () => (await staff("/modules")).json();
  expect(await modules()).toEqual(["auth"]);
  const discount = await change({ callbacks: [{ kind: "discount", variantId: "group" }] }, 1);
  assert((await discount()).ok);
  expect(await modules()).toEqual(["auth"]);
  const first = await change({ callbacks: [paid] }, 2);
  assert((await first()).ok);
  expect(await modules()).toEqual(["auth", "jobs:report"]);
  const queue = makeJobs({
    db: env.DB,
    environmentId: "walks",
    revision: "2",
    handlers: [],
    preview: false,
  });
  const event = checkoutPaid({
    id: "receipt",
    offer: "recording",
    recipientId: "ada",
    resources: [],
  });
  expect(await Effect.runPromise(queue.enqueue(event))).toBe(true);
  const remove = await change({}, 3);
  expect((await staff("/jobs")).status).toBe(503);
  await runtime.scheduled();
  expect(delivered).toEqual([]);
  assert((await remove()).ok);
  await runtime.scheduled();
  const paused = await report("?status=paused");
  expect(paused.deliveries).toMatchObject([
    { handler: "checkout.paid", status: "paused", attempts: 0, manual: false },
  ]);
  // Staff can still find the payment that no release handles.
  expect(await modules()).toEqual(["auth", "jobs:report"]);
  expect(JSON.stringify(paused)).not.toMatch(/receipt|recording|ada/u);
  expect((await site.fetch(request("/jobs"))).status).toBe(404);
  expect((await first()).status).toBe(409);

  const restore = await change({ callbacks: [paid] }, 4);
  assert((await restore()).ok);
  await runtime.scheduled();
  expect(await Effect.runPromise(queue.enqueue(event))).toBe(false);
  await runtime.scheduled();
  expect(delivered).toEqual([
    {
      kind: "checkout.paid",
      version: 1,
      checkout: { id: "receipt", offer: "recording", recipientId: "ada", resources: [] },
      deliveryId: paused.deliveries[0]?.deliveryId,
      attempt: 1,
    },
  ]);
  expect((await report()).deliveries).toMatchObject([{ status: "sent", attempts: 1 }]);
});

it("recovery delivers a missed London report at its original time after the clocks change", async ({
  onTestFinished,
}) => {
  onTestFinished(() => {
    vi.useRealTimers();
  });
  vi.setSystemTime(new Date("2026-03-25T12:00:00Z"));
  const deliveries: JobInvocation[] = [];
  const { runtime, change, staff, report } = await start(async (input) => {
    deliveries.push(input);
  });
  const activate = await change({ callbacks: [weekly] }, 1);
  assert((await activate()).ok);
  vi.setSystemTime(new Date("2026-03-30T10:00:00Z"));
  assert((await staff("/initialize", {})).ok);
  await runtime.scheduled();
  await runtime.scheduled();
  expect(deliveries).toMatchObject([
    {
      name: "groups",
      manual: false,
      attempt: 1,
      scheduledAt: "2026-03-30T08:00:00.000Z",
    },
  ]);
  expect((await report()).schedules).toMatchObject([
    { nextAt: Date.parse("2026-04-06T08:00:00Z") },
  ]);
});

it("a manual run can recover after backoff and a staff retry keeps the same delivery ID", async ({
  onTestFinished,
}) => {
  onTestFinished(() => {
    vi.useRealTimers();
  });
  vi.setSystemTime(new Date("2026-03-21T08:30:00Z"));
  const reports: JobInvocation[] = [];
  const { runtime, change, staff, report } = await start(async (input) => {
    if (input.attempt <= 6) throw new Error("private customer email");
    reports.push(input);
  });
  const activate = await change({ callbacks: [weekly] }, 1);
  assert((await activate()).ok);
  const trigger = () => staff("/jobs/trigger", { name: "groups", key: "staff-run" });
  expect(await (await trigger()).json()).toEqual({ triggered: true });
  expect(await (await trigger()).json()).toEqual({ triggered: false });
  const initial = await report();
  expect(initial.schedules).toEqual([
    {
      name: "groups",
      timezone: "Europe/London",
      cron: "0 9 * * MON",
      nextAt: Date.parse("2026-03-23T09:00:00Z"),
    },
  ]);
  expect(initial.deliveries).toMatchObject([
    {
      status: "pending",
      attempts: 1,
      error: "Handler failed",
      manual: true,
      createdAt: expect.any(Number),
    },
  ]);
  expect(JSON.stringify(initial)).not.toMatch(/staff-run|customer/u);
  const id = initial.deliveries[0]?.deliveryId;
  assert(id);
  const retry = () => staff("/jobs/" + id + "/retry", {});
  expect(await (await retry()).json()).toEqual({ retried: false });
  for (const minutes of [1, 5, 30, 120, 480]) {
    vi.setSystemTime(Date.now() + minutes * 60_000 + 1);
    await runtime.scheduled();
  }
  expect((await report("?status=failed")).deliveries).toMatchObject([
    { deliveryId: id, attempts: 6 },
  ]);
  expect(await (await retry()).json()).toEqual({ retried: true });
  expect(await (await retry()).json()).toEqual({ retried: false });
  expect(reports).toMatchObject([
    {
      deliveryId: id,
      attempt: 7,
      name: "groups",
      manual: true,
      scheduledAt: "2026-03-21T08:30:00.000Z",
    },
  ]);
  expect((await report()).deliveries).toMatchObject([
    { status: "sent", deliveryId: id, attempts: 7 },
  ]);
});

it("a preview ignores the automatic clock and separates job grants on managed calls", async ({
  onTestFinished,
}) => {
  onTestFinished(() => {
    vi.useRealTimers();
  });
  vi.setSystemTime(new Date("2026-03-21T08:30:00Z"));
  const runtime = new Runtime(createExecutionContext(), base);
  const reports: JobInvocation[] = [];
  const invoke: InvokeJob = async (input) => {
    reports.push(input);
  };
  const release = { deployment: 1, preview: true };
  assert((await runtime.fetch(request("/initialize", {}))).ok);
  const prepared = await runtime.fetch(request("/schema/prepare", { callbacks: [weekly] }));
  assert(prepared.ok);
  const revision = await prepared.text();
  await runtime.activateJobs(revision, release);
  function call(grant: string, path: string, body?: JsonObject) {
    const input = request(path, body);
    input.headers.set("X-Pakshi-Staff", "sam");
    input.headers.set("X-Pakshi-Permissions", JSON.stringify([grant]));
    input.headers.set("X-Pakshi-Schema", revision);
    return runtime.managedJobs(input, release, invoke);
  }
  vi.setSystemTime(new Date("2026-03-30T10:30:00Z"));
  await runtime.drain(undefined, revision, release, invoke);
  const result = await (await call("jobs.read", "/jobs")).json<JobsReport>();
  expect(result.schedules).toMatchObject([{ name: "groups", nextAt: null }]);
  expect(result.deliveries).toEqual([]);
  const action = { name: "groups", key: "test" };
  expect((await call("jobs.read", "/jobs/trigger", action)).status).toBe(403);
  expect((await call("jobs.run", "/jobs")).status).toBe(403);
  expect((await call("jobs.run", "/jobs/abc/retry", {})).status).toBe(403);
  expect((await call("jobs.run", "/jobs/trigger", { ...action, owner: "ada" })).status).toBe(400);
  expect((await call("jobs.read", "/jobs?status=all")).status).toBe(400);
  expect((await call("jobs.run", "/jobs/trigger", action)).status).toBe(200);
  expect(reports).toMatchObject([{ name: "groups", manual: true }]);
});
