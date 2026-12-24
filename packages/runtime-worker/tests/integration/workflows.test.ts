import { Caller, defineModule, Environment, operation, staffOperation } from "@pakshi/runtime";
import type { Json } from "@repo/protocol";
import type { ManagedWorkflowHost, WorkflowRun, WorkflowSignal } from "@repo/workflow-protocol";
import { WorkflowUnavailable } from "@repo/workflow-protocol/runtime";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { Effect, Schema } from "effect";
import { assert, beforeAll, expect, it } from "vitest";
import { z } from "zod";

import Runtime, { install as installModule, SiteApi } from "../../src/index.ts";
import { memoryQueue, setUp, siteClient } from "../client.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      LIMITER: RateLimit;
      IMAGES: ImagesBinding;
    }
  }
}

const reportId = z.object({ id: z.uuidv4() });
const pin = { name: "booking", revision: "a".repeat(64), sdk: "modules-v2" };
const selection = { deployment: 1, active: [pin] };
const start = { name: "booking", key: "walk-5", input: { bookingId: "walk-5" } };
const signal = { type: "staff-decision", payload: { approved: true } };
const revised = "b".repeat(64);
const operator = { Authorization: "Bearer private", "X-Pakshi-Workflow-Deployment": "1" };
const member = {
  ...operator,
  "X-Pakshi-Staff": "coordinator",
  "X-Pakshi-Permissions": '["workflows.manage"]',
};

function staff(path: string, body?: Json, headers: HeadersInit = operator) {
  return new Request("https://staff/" + path, {
    method: body === undefined ? "GET" : "POST",
    body: body === undefined ? null : JSON.stringify(body),
    headers,
  });
}

class Host implements ManagedWorkflowHost {
  offline = false;
  withdrawn = false;
  readonly instances = new Map<string, WorkflowRun>();
  readonly decisions = new Map<string, WorkflowSignal>();

  async verify() {
    return !this.withdrawn;
  }
  async create(run: WorkflowRun) {
    if (this.offline) throw new Error("Unavailable");
    this.instances.set(run.id, run);
  }
  async status(run: WorkflowRun) {
    if (!this.instances.has(run.id)) throw new Error("Missing instance");
    return this.decisions.has(run.id)
      ? { status: "complete" as const }
      : { status: "waiting" as const };
  }
  async send(run: WorkflowRun, decision: WorkflowSignal) {
    this.decisions.set(run.id, decision);
  }
  async delete(run: WorkflowRun) {
    this.instances.delete(run.id);
  }
}

const config = (season: string) => ({
  modules: [{ id: "booking", runtime: "@walks/booking", options: { season } }],
});

async function install(environment: { PREVIEW?: boolean } = {}) {
  const host = new Host();
  const context = createExecutionContext();
  const bindings = {
    ...environment,
    CONFIG: config("winter"),
    DB: env.DB,
    FILES: env.FILES,
    LIMITER: env.LIMITER,
    IMAGES: env.IMAGES,
    MODULE_SECRET: "one long secret for each environment",
    JOBS: memoryQueue().queue,
    RUN_ID: "test",
    MODE: "simulated",
    STAFF_TOKEN: "private",
    WORKFLOW_ENVIRONMENT: "runtime-production-walks",
    WORKFLOW_HOST: host,
  } as const;
  const runtime = new Runtime(context, bindings);
  await setUp(runtime, bindings);
  expect((await runtime.fetch(staff("workflow-catalogue/activate", selection))).status).toBe(200);
  const site = (props: { schema?: string; deployment?: number } = {}) =>
    new SiteApi(Object.assign(createExecutionContext(), { props }), bindings);
  return { runtime, site: site(), siteOf: site, host };
}

/** Prepares two releases of the site, and makes the first one live as the managed host does. */
async function managed() {
  const { runtime, siteOf, host } = await install();
  async function prepare(season: string, deployment: number, revision: string) {
    const prepared = await runtime.fetch(staff("schema/prepare", config(season)));
    assert(prepared.ok);
    const release = await prepared.text();
    return { release, deployment, active: [{ ...pin, revision }] };
  }
  const spring = await prepare("spring", 2, pin.revision);
  const summer = await prepare("summer", 3, revised);
  const activate = async (next: typeof spring) =>
    assert((await runtime.fetch(staff("workflow-catalogue/activate", next))).ok);
  await activate(spring);
  const site = ({ release, deployment }: typeof spring) =>
    siteClient(siteOf({ schema: release, deployment }));
  const season = (id: string) => {
    const run = host.instances.get(id);
    if (!run) throw new Error("The workflow never started.");
    return runtime.workflowInvoke(run, { module: "booking", operation: "season", input: null });
  };
  return { runtime, host, spring, summer, activate, site, season };
}

const booking = defineModule({
  name: "booking",
  options: Schema.Struct({ season: Schema.String }),
  permissions: { manage: { label: "Manage bookings" } },
  make: Effect.fnUntraced(function* ({ season }) {
    const { preview } = yield* Environment;
    return {
      staff: {
        isPreview: staffOperation({
          permission: "manage",
          input: Schema.Null,
          output: Schema.Boolean,
          run: () => Effect.succeed(preview),
        }),
      },
      site: {
        season: operation(Schema.Null, Schema.String, () => Effect.succeed(season)),
        isPreview: operation(Schema.Null, Schema.Boolean, () => Effect.succeed(preview)),
        hasSession: operation(
          Schema.Null,
          Schema.Boolean,
          Effect.fnUntraced(function* () {
            const caller = yield* Caller;
            return Boolean((yield* caller.user) || (yield* caller.guest));
          }),
        ),
      },
    };
  }),
});

beforeAll(() => installModule(booking));

it("limits starts and decisions to authorised staff and release selection to the operator", async () => {
  const { runtime, site } = await install();
  const reader = { ...member, "X-Pakshi-Permissions": '["orders.read"]' };
  expect((await runtime.fetch(staff("workflows", start, {}))).status).toBe(401);
  expect((await runtime.fetch(staff("workflows", start, reader))).status).toBe(403);
  expect(
    (await runtime.fetch(staff("workflow-catalogue/activate", selection, member))).status,
  ).toBe(403);
  expect((await site.fetch(staff("workflows", start))).status).toBe(404);
  expect(
    (await runtime.fetch(staff("workflows", { ...start, cookie: "visitor" }, member))).status,
  ).toBe(400);
  const report = await runtime.fetch(staff("workflows", start, member));
  const { id } = reportId.parse(await report.json());
  const path = "workflows/" + id;
  expect((await runtime.fetch(staff(path, undefined, reader))).status).toBe(403);
  expect((await runtime.fetch(staff("workflows", undefined, reader))).status).toBe(403);
  expect((await runtime.fetch(staff("workflows", undefined, {}))).status).toBe(401);
  expect((await runtime.fetch(staff("workflows?state=all", undefined, member))).status).toBe(400);
  const list = await runtime.fetch(staff("workflows?state=open", undefined, member));
  expect(await list.json()).toMatchObject({
    workflows: [{ name: "booking", fields: [{ name: "bookingId", kind: "text" }] }],
    runs: [{ id, key: "walk-5", status: "waiting" }],
  });
  expect((await runtime.fetch(staff(path + "/signals", signal, reader))).status).toBe(403);
  expect((await runtime.fetch(staff(path + "/signals", signal, member))).status).toBe(200);
  expect(await (await runtime.fetch(staff(path, undefined, member))).json()).toMatchObject({
    ...pin,
    id,
    status: "complete",
  });
  const changed = { ...signal, payload: { approved: false } };
  expect((await runtime.fetch(staff(path + "/signals", changed, member))).status).toBe(409);
  expect((await runtime.fetch(staff(path + "/delete", null, reader))).status).toBe(403);
  expect((await runtime.fetch(staff(path + "/delete", null, member))).status).toBe(204);
  expect((await runtime.fetch(staff(path, undefined, member))).status).toBe(404);
  const again = await runtime.fetch(staff("workflows", start, member));
  expect(again.status).toBe(409);
  expect(await again.text()).toContain("Staff deleted the run with this reference");
});

it("recovers an acknowledged start and staff signal on the retained revision during a drain", async () => {
  const { runtime, host } = await install();
  host.offline = true;
  const report = await (await runtime.fetch(staff("workflows", start))).json();
  expect(report).toMatchObject({ status: "pending", issue: "host_unavailable" });
  const { id } = reportId.parse(report);
  expect((await runtime.fetch(staff(`workflows/${id}/signals`, signal))).ok).toBe(true);
  const next = { deployment: 2, active: [{ ...pin, revision: "b".repeat(64) }] };
  expect((await runtime.fetch(staff("workflow-catalogue/activate", next))).ok).toBe(true);
  host.offline = false;
  await runtime.drain();
  expect(host.instances.get(id)).toMatchObject(pin);
  expect(host.decisions.get(id)).toEqual(signal);
  const saved = await runtime.fetch(staff("workflows", start));
  expect(await saved.json()).toMatchObject({ id, status: "complete" });
  expect((await runtime.fetch(staff("workflows", { ...start, input: null }))).status).toBe(409);
});

it("gives a run the site's modules without a visitor or guest session", async () => {
  const { runtime, site, host } = await install();
  const { id } = reportId.parse(await (await runtime.fetch(staff("workflows", start))).json());
  const run = host.instances.get(id);
  if (!run) throw new Error("The workflow never started.");
  const call = {
    module: "booking",
    operation: "hasSession",
    input: null,
    credentials: { guest: await siteClient(site).guest(), cookie: "visitor" },
  };
  expect(await site.invoke(call)).toBe(true);
  expect(await runtime.workflowInput(run)).toEqual(start.input);
  expect(await runtime.workflowInvoke(run, call)).toBe(false);
  await expect(
    runtime.workflowInvoke({ ...run, environment: "runtime-preview-walks" }, call),
  ).rejects.toThrow(WorkflowUnavailable);
  host.withdrawn = true;
  expect((await runtime.fetch(staff("workflow-catalogue/verify", selection))).status).toBe(409);
});

it("lets the site start, read and signal its own workflow", async () => {
  const { site, host } = await install();
  const { invoke } = siteClient(site);
  const run = await invoke<{ id: string }>("workflows", "start", start);
  expect(host.instances.get(run.id)).toMatchObject(pin);
  expect(await invoke("workflows", "start", start)).toEqual({ id: run.id, status: "waiting" });
  await invoke("workflows", "signal", { id: run.id, ...signal });
  expect(await invoke("workflows", "status", { id: run.id })).toMatchObject({ status: "complete" });
  expect(host.decisions.get(run.id)).toEqual(signal);
  expect(await invoke("workflows", "status", { id: crypto.randomUUID() })).toBeNull();
  await expect(invoke("workflows", "start", { ...start, input: null })).rejects.toThrow(
    /different/iu,
  );
});

it("keeps a run started by staff on the release that was live", async () => {
  const { runtime, spring, summer, activate, season } = await managed();
  const release = { id: spring.release, deployment: spring.deployment };
  const started = await runtime.managedStaff(release, staff("workflows", start, member));
  const { id } = reportId.parse(await started.json());
  await activate(summer);
  expect(await season(id)).toBe("spring");
});

it("offers workflow runs in Studio only if the site has workflows", async () => {
  const { runtime, spring } = await managed();
  const offers = async (workflows: boolean) => {
    const release = { id: spring.release, deployment: spring.deployment, workflows };
    const entries = await runtime.managedStaff(release, staff("api/studio/entries", null, member));
    return (await entries.text()).includes('"/activity/workflows"');
  };
  expect(await offers(true)).toBe(true);
  expect(await offers(false)).toBe(false);
});

it("asks a site to retry a start while its workflow code is changing", async () => {
  const { host, spring, summer, activate, site, season } = await managed();
  const retry = /changing\. Retry/u;
  await expect(site(summer).invoke("workflows", "start", start)).rejects.toThrow(retry);
  await activate(summer);
  await expect(site(spring).invoke("workflows", "start", start)).rejects.toThrow(retry);
  // The refused starts did not use up the key.
  const { id } = await site(summer).invoke<{ id: string }>("workflows", "start", start);
  expect(host.instances.get(id)).toMatchObject({ ...pin, revision: revised });
  expect(await season(id)).toBe("summer");
});

it("gives a run started inside an older run the code and release that are live", async () => {
  const { runtime, host, spring, summer, activate, site, season } = await managed();
  const first = await site(spring).invoke<{ id: string }>("workflows", "start", start);
  const run = host.instances.get(first.id);
  assert(run);
  await activate(summer);
  const next = await runtime.workflowInvoke(run, {
    module: "workflows",
    operation: "start",
    input: { ...start, key: "walk-6" },
  });
  const { id } = reportId.parse(next);
  expect(host.instances.get(id)).toMatchObject({ ...pin, revision: revised });
  expect(await season(id)).toBe("summer");
});

it.each([true, false])(
  "tells every caller's modules whether it is a preview: %s",
  async (preview) => {
    const { runtime, site, host } = await install(preview ? { PREVIEW: true } : {});
    const call = { module: "booking", operation: "isPreview", input: null };
    const { id } = reportId.parse(await (await runtime.fetch(staff("workflows", start))).json());
    const run = host.instances.get(id);
    assert(run);
    expect(await site.invoke(call)).toBe(preview);
    expect(await runtime.workflowInvoke(run, call)).toBe(preview);
    const answer = await runtime.fetch(staff("api/booking/isPreview", null));
    expect(await answer.json()).toBe(preview);
  },
);
