import { Caller, defineModule, operation } from "@pakshi/runtime";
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
const site = async () => null;
const start = { name: "booking", key: "walk-5", input: { bookingId: "walk-5" } };
const signal = { type: "staff-decision", payload: { approved: true } };
const operator = { Authorization: "Bearer private" };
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
  readonly instances = new Map<string, WorkflowRun>();
  readonly decisions = new Map<string, WorkflowSignal>();

  async verify() {
    return true;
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

/** Prepares a release and makes it live, as a deployment does. */
async function deploy(runtime: Runtime, season: string, deployment: number, revision: string) {
  const send = async (path: string, body: Json) => {
    const response = await runtime.fetch(staff(path, body));
    assert(response.ok, path);
    return response.text();
  };
  const next = {
    version: "build:" + deployment,
    deployment,
    revision: await send("schema/prepare", config(season)),
  };
  await send("schema/begin", next);
  await send("schema/confirm", next);
  await send("workflow-catalogue/activate", { deployment, active: [{ ...pin, revision }] });
}

async function install() {
  const host = new Host();
  const context = createExecutionContext();
  const bindings = {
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
    STAFF_ORIGIN: "https://staff",
    WORKFLOW_ENVIRONMENT: "runtime-production-walks",
    WORKFLOW_HOST: host,
  } as const;
  const runtime = new Runtime(context, bindings);
  await setUp(runtime, bindings);
  await deploy(runtime, "winter", selection.deployment, pin.revision);
  return { runtime, site: new SiteApi(createExecutionContext(), bindings), host };
}

const booking = defineModule({
  name: "booking",
  options: Schema.Struct({ season: Schema.String }),
  make: ({ season }) =>
    Effect.succeed({
      site: {
        season: operation(Schema.Null, Schema.String, () => Effect.succeed(season)),
        hasSession: operation(
          Schema.Null,
          Schema.Boolean,
          Effect.fnUntraced(function* () {
            const caller = yield* Caller;
            return Boolean((yield* caller.user) || (yield* caller.guest));
          }),
        ),
      },
    }),
});

beforeAll(() => installModule(booking));

it("lets only authorised staff start, read, signal and delete runs, and only the operator pick a release", async () => {
  const { runtime, site } = await install();
  const status = async (path: string, body?: Json, headers?: HeadersInit) =>
    (await runtime.fetch(staff(path, body, headers))).status;
  expect((await site.fetch(staff("workflows", start))).status).toBe(404);
  expect(await status("workflows", start, {})).toBe(401);
  expect(await status("workflow-catalogue/activate", selection, member)).toBe(403);

  const started = await runtime.fetch(staff("workflows", start, member));
  const path = "workflows/" + reportId.parse(await started.json()).id;
  const reader = { ...member, "X-Pakshi-Permissions": '["orders.read"]' };
  for (const [refused, body] of [
    ["workflows", start],
    ["workflows", undefined],
    [path, undefined],
    [path + "/signals", signal],
    [path + "/delete", null],
  ] as const)
    expect(await status(refused, body, reader)).toBe(403);

  expect(await status(path + "/signals", signal, member)).toBe(200);
  const read = await runtime.fetch(staff(path, undefined, member));
  expect(await read.json()).toMatchObject({ ...pin, status: "complete" });
  expect(await status(path + "/delete", null, member)).toBe(204);
  expect(await status(path, undefined, member)).toBe(404);
});

it("finishes an accepted start and decision on their own code and release after an outage", async () => {
  const { runtime, host } = await install();
  await deploy(runtime, "spring", 2, pin.revision);
  host.offline = true;
  const accepted = await runtime.managedStaff({ site }, staff("workflows", start, member));
  const report = await accepted.json();
  expect(report).toMatchObject({ status: "pending", issue: "host_unavailable" });
  const { id } = reportId.parse(report);
  expect((await runtime.fetch(staff(`workflows/${id}/signals`, signal))).ok).toBe(true);
  const changed = { ...signal, payload: { approved: false } };
  expect((await runtime.fetch(staff(`workflows/${id}/signals`, changed))).status).toBe(409);

  await deploy(runtime, "summer", 3, "b".repeat(64));
  host.offline = false;
  await runtime.drain();
  const run = host.instances.get(id);
  assert(run);
  expect(run).toMatchObject(pin);
  expect(host.decisions.get(id)).toEqual(signal);
  const season = { module: "booking", operation: "season", input: null };
  expect(await runtime.workflowInvoke(run, season)).toBe("spring");
});

it("gives a run the site's modules without a visitor or guest session", async () => {
  const { runtime, site, host } = await install();
  const { id } = reportId.parse(await (await runtime.fetch(staff("workflows", start))).json());
  const run = host.instances.get(id);
  assert(run);
  const call = {
    module: "booking",
    operation: "hasSession",
    input: null,
    credentials: { guest: await siteClient(site).guest(), cookie: "visitor" },
  };
  expect(await site.invoke(call)).toBe(true);
  expect(await runtime.workflowInvoke(run, call)).toBe(false);
  await expect(
    runtime.workflowInvoke({ ...run, environment: "runtime-preview-walks" }, call),
  ).rejects.toThrow(WorkflowUnavailable);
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
});
