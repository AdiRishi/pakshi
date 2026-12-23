import { defineRuntimeModule, operation } from "@pakshi/runtime";
import type { Json } from "@repo/protocol";
import type { ManagedWorkflowHost, WorkflowRun, WorkflowSignal } from "@repo/workflow-protocol";
import { WorkflowUnavailable } from "@repo/workflow-protocol/runtime";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { Effect, Schema } from "effect";
import { expect, it } from "vitest";
import { z } from "zod";

import Runtime, { SiteApi } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const reportId = z.object({ id: z.uuidv4() });
const pin = { name: "booking", revision: "a".repeat(64), sdk: "modules-v2" };
const selection = { deployment: 1, active: [pin] };
const booking = { name: "booking", key: "walk-5", input: { bookingId: "walk-5" } };
const signal = { type: "staff-decision", payload: { approved: true } };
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
}

async function install() {
  const host = new Host();
  const context = createExecutionContext();
  const bindings = {
    CONFIG: { extensions: [{ id: "extension", name: "booking", version: "1.0.0", options: {} }] },
    DB: env.DB,
    RUN_ID: "test",
    MODE: "simulated",
    STAFF_TOKEN: "private",
    WORKFLOW_ENVIRONMENT: "runtime-production-walks",
    WORKFLOW_HOST: host,
  } as const;
  const runtime = new Runtime(context, bindings);
  expect((await runtime.fetch(staff("initialize", {}))).status).toBe(200);
  expect((await runtime.fetch(staff("workflow-catalogue/activate", selection))).status).toBe(200);
  return { runtime, site: new SiteApi(context, bindings), host };
}

SiteApi.catalogue.install(
  defineRuntimeModule({
    name: "booking",
    version: "1.0.0",
    options: Schema.Struct({}),
    setup: () => ({
      site: {
        hasSession: operation(Schema.Null, Schema.Boolean, (_input, caller) =>
          Effect.succeed(Boolean(caller.user || caller.guestId)),
        ),
      },
    }),
  }),
);

it("limits starts and decisions to authorised staff and release selection to the operator", async () => {
  const { runtime, site } = await install();
  const reader = { ...member, "X-Pakshi-Permissions": '["inbox.read"]' };
  expect((await runtime.fetch(staff("workflows", booking, {}))).status).toBe(401);
  expect((await runtime.fetch(staff("workflows", booking, reader))).status).toBe(403);
  expect(
    (await runtime.fetch(staff("workflow-catalogue/activate", selection, member))).status,
  ).toBe(403);
  expect((await site.fetch(staff("workflows", booking))).status).toBe(404);
  expect(
    (await runtime.fetch(staff("workflows", { ...booking, cookie: "visitor" }, member))).status,
  ).toBe(400);
  const report = await runtime.fetch(staff("workflows", booking, member));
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
  expect(await (await runtime.fetch(staff("modules"))).json()).toContain("workflows:list");
  const undeployed = { Authorization: operator.Authorization };
  expect(await (await runtime.fetch(staff("modules", undefined, undeployed))).json()).toEqual([
    "booking",
  ]);
  expect((await runtime.fetch(staff(path + "/signals", signal, reader))).status).toBe(403);
  expect((await runtime.fetch(staff(path + "/signals", signal, member))).status).toBe(200);
  expect(await (await runtime.fetch(staff(path, undefined, member))).json()).toMatchObject({
    ...pin,
    id,
    status: "complete",
  });
  const changed = { ...signal, payload: { approved: false } };
  expect((await runtime.fetch(staff(path + "/signals", changed, member))).status).toBe(409);
});

it("recovers an acknowledged start and staff signal on the retained revision during a drain", async () => {
  const { runtime, host } = await install();
  host.offline = true;
  const report = await (await runtime.fetch(staff("workflows", booking))).json();
  expect(report).toMatchObject({ status: "pending", issue: "host_unavailable" });
  const { id } = reportId.parse(report);
  expect((await runtime.fetch(staff(`workflows/${id}/signals`, signal))).ok).toBe(true);
  const next = { deployment: 2, active: [{ ...pin, revision: "b".repeat(64) }] };
  expect((await runtime.fetch(staff("workflow-catalogue/activate", next))).ok).toBe(true);
  host.offline = false;
  await runtime.drain();
  expect(host.instances.get(id)).toMatchObject(pin);
  expect(host.decisions.get(id)).toEqual(signal);
  const saved = await runtime.fetch(staff("workflows", booking));
  expect(await saved.json()).toMatchObject({ id, status: "complete" });
  expect((await runtime.fetch(staff("workflows", { ...booking, input: null }))).status).toBe(409);
});

it("admits a pinned SDK call without carrying a visitor or guest session", async () => {
  const { runtime, site, host } = await install();
  const { id } = reportId.parse(await (await runtime.fetch(staff("workflows", booking))).json());
  const run = host.instances.get(id);
  if (!run) throw new Error("The workflow never started.");
  const request = {
    name: "booking",
    version: "1.0.0",
    method: "hasSession",
    input: null,
    guest: await site.guest(),
    cookie: "visitor",
  };
  expect(await site.invoke(request)).toBe(true);
  expect(await runtime.workflowInput(run)).toEqual(booking.input);
  expect(await runtime.workflowInvoke(run, request)).toBe(false);
  await expect(
    runtime.workflowInvoke({ ...run, environment: "runtime-preview-walks" }, request),
  ).rejects.toThrow(WorkflowUnavailable);
  host.withdrawn = true;
  expect((await runtime.fetch(staff("workflow-catalogue/verify", selection))).status).toBe(409);
});
