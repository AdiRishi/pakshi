import type { ModuleBinding } from "@repo/protocol";
import { env } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import type { WorkflowHost, WorkflowRun, WorkflowSignal, WorkflowStatus } from "../../src/index.ts";
import {
  makeWorkflowRuns,
  WorkflowConflict,
  WorkflowInUse,
  WorkflowUnavailable,
} from "../../src/runtime.ts";
import { standaloneWorkflows } from "../../src/worker.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const original = { name: "booking", revision: "a".repeat(64), sdk: "modules-v2" };
const updated = { name: "booking", revision: "b".repeat(64), sdk: "modules-v3" };
const booking = { name: "booking", key: "reservation-9", input: { group: 2, walk: "Bay" } };
const approval = { type: "staff-decision", payload: { decisionId: "dec-8" } };

class Engine implements WorkflowHost {
  offline = false;
  acceptingEvents = true;
  statusAtHost: WorkflowStatus = "waiting";
  readonly instances = new Map<string, WorkflowRun>();
  readonly events = new Map<string, WorkflowSignal>();

  async create(run: WorkflowRun) {
    if (this.offline) throw new Error("Internal host details");
    this.instances.set(run.id, run);
  }

  async status(run: WorkflowRun) {
    if (!this.instances.has(run.id)) throw new Error("Missing instance");
    return { status: this.statusAtHost };
  }

  async send(run: WorkflowRun, event: WorkflowSignal) {
    if (!this.acceptingEvents) throw new Error("Signal unavailable");
    this.events.set(run.id, event);
  }
}

async function open(host: WorkflowHost, environment = "production-trails") {
  const sdk: ModuleBinding = {
    async invoke({ cookie, guest, input }) {
      return { signedIn: Boolean(cookie || guest), input };
    },
  };
  const runs = makeWorkflowRuns({
    db: env.DB,
    environment,
    host,
    sdks: new Map([
      [original.sdk, sdk],
      [updated.sdk, sdk],
    ]),
  });
  await runs.initialize();
  return runs;
}

it("keeps the first code and SDK across concurrent starts, retries and changed releases", async () => {
  const runs = await open(new Engine());
  await runs.activate([original]);
  const [first, second] = await Promise.all([runs.start(booking), runs.start(booking)]);
  expect(second).toEqual(first);
  expect(await runs.requiredRevisions()).toEqual([original]);
  await expect(runs.activate([updated])).rejects.toThrow(WorkflowInUse);
  await expect(runs.activate([updated], [{ ...original, sdk: updated.sdk }])).rejects.toThrow(
    WorkflowInUse,
  );
  await runs.activate([updated], [original]);
  expect(await runs.start({ ...booking, input: { walk: "Bay", group: 2 } })).toEqual(first);
  await expect(runs.start({ ...booking, input: { walk: "Lighthouse", group: 2 } })).rejects.toThrow(
    WorkflowConflict,
  );
  expect(await runs.start({ ...booking, key: "reservation-10" })).toMatchObject(updated);
});

it("cannot retire a revision concurrently pinned by a new run", async () => {
  const runs = await open(new Engine());
  await runs.activate([original]);
  const [run, retired] = await Promise.all([
    runs.start(booking),
    runs.activate([updated]).then(
      () => true,
      (error) => {
        expect(error).toBeInstanceOf(WorkflowInUse);
        return false;
      },
    ),
  ]);
  expect(run).toMatchObject(retired ? updated : original);
});

it("recovers a saved start and a queued decision on the original implementation without a caller retry", async () => {
  const host = new Engine();
  const runs = await open(host);
  await runs.activate([original]);
  host.offline = true;
  const run = await runs.start(booking);
  expect(run).toMatchObject({ status: "pending", issue: "host_unavailable" });
  await runs.signal(run.id, approval);
  await runs.activate([updated], [original]);

  const recovered = await open(host);
  host.offline = false;
  host.acceptingEvents = false;
  await recovered.recover();
  expect(host.instances.get(run.id)).toMatchObject(original);
  expect(await recovered.inspect(run.id)).toMatchObject({
    status: "waiting",
    issue: "signal_pending",
  });
  host.acceptingEvents = true;
  expect(await recovered.inspect(run.id)).toMatchObject({ issue: "signal_pending" });
  expect(host.events.has(run.id)).toBe(false);
  await recovered.recover();
  expect(host.events.get(run.id)).toEqual(approval);
  await recovered.signal(run.id, approval);
  await expect(recovered.signal(run.id, { ...approval, payload: "replace" })).rejects.toThrow(
    WorkflowConflict,
  );
});

it("retains an ended run after its code is removed and ignores a late approval", async () => {
  const host = new Engine();
  const runs = await open(host);
  await runs.activate([original]);
  const run = await runs.start(booking);
  host.statusAtHost = "timed_out";
  expect(await runs.signal(run.id, approval)).toMatchObject({ status: "timed_out" });
  expect(await runs.requiredRevisions()).toEqual([]);
  await runs.activate([]);
  host.instances.clear();
  expect(await runs.start(booking)).toMatchObject({ id: run.id, status: "timed_out" });
  expect(host.events.has(run.id)).toBe(false);
});

it("keeps matching keys private to each environment and rejects substituted run identities", async () => {
  const host = new Engine();
  const live = await open(host);
  const preview = await open(host, "preview-trails");
  await live.activate([original]);
  await preview.activate([original]);
  const run = await live.start(booking);
  const draft = await preview.start(booking);
  expect(draft.id).not.toBe(run.id);
  expect(await preview.signal(run.id, approval)).toBeNull();
  expect(await preview.inspect(run.id)).toBeNull();
  const pin = host.instances.get(run.id);
  assert(pin);
  await expect(preview.workflowInput(pin)).rejects.toThrow(WorkflowUnavailable);
  await expect(live.workflowInput({ ...pin, ...updated })).rejects.toThrow(WorkflowUnavailable);
  expect(await live.workflowInput(pin)).toEqual(booking.input);
  expect(
    await live.workflowInvoke(pin, {
      name: "walks",
      version: "1",
      method: "decision",
      input: booking.input,
      cookie: "visitor-session",
      guest: "guest-credential",
    }),
  ).toEqual({ signedIn: false, input: booking.input });
  expect(host.events.has(run.id)).toBe(false);
});

it("reports a missing standalone binding and holds its pinned revision for recovery", async () => {
  const runs = await open(standaloneWorkflows([]));
  await runs.activate([original]);
  const run = await runs.start(booking);
  expect(run).toMatchObject({ status: "pending", issue: "binding_unavailable" });
  await expect(runs.activate([updated])).rejects.toThrow(WorkflowInUse);
  const restored = await open(new Engine());
  expect(await restored.inspect(run.id)).toMatchObject({ status: "pending" });
  await restored.recover();
  expect(await restored.inspect(run.id)).toMatchObject({
    ...original,
    status: "waiting",
    issue: null,
  });
});

it("rejects a delayed or conflicting release after selecting a newer workflow", async () => {
  const runs = await open(new Engine());
  await runs.activate([original], [], 1);
  await runs.activate([updated], [], 2);
  await runs.activate([updated], [], 2);
  await expect(runs.activate([original], [], 1)).rejects.toThrow(WorkflowInUse);
  await expect(runs.activate([original], [], 2)).rejects.toThrow(WorkflowInUse);
  expect(await runs.start(booking)).toMatchObject(updated);
});

it("refuses a new start while the host route and D1 disagree but preserves a saved key", async () => {
  const runs = await open(new Engine());
  await runs.activate([original], [], 3);
  const early = await runs.start(booking, 3);
  const later = { ...booking, key: "later" };
  await expect(runs.start(later, 4)).rejects.toThrow(WorkflowConflict);
  await runs.activate([updated], [original], 4);
  await expect(runs.start(later, 3)).rejects.toThrow(WorkflowConflict);
  expect((await runs.start(booking, 4)).id).toBe(early.id);
  expect(await runs.start(later, 4)).toMatchObject(updated);
});

it("keeps the selected implementation when opening an unnumbered catalogue", async () => {
  await env.DB.batch([
    env.DB.prepare(
      "CREATE TABLE workflow_catalogue (environment TEXT PRIMARY KEY, active TEXT NOT NULL) STRICT",
    ),
    env.DB.prepare("INSERT INTO workflow_catalogue VALUES ('production-trails', ?)").bind(
      JSON.stringify([original]),
    ),
  ]);
  const runs = await open(new Engine());
  expect(await runs.start(booking)).toMatchObject(original);
  await runs.activate([updated], [original], 1);
  await expect(runs.activate([original])).rejects.toThrow(WorkflowInUse);
  expect(await runs.start({ ...booking, key: "later" })).toMatchObject(updated);
});

it("lists open and ended runs newest first with the names of earlier fields but none of their values", async () => {
  const host = new Engine();
  const runs = await open(host);
  const closing = { ...original, name: "closing", revision: "c".repeat(64) };
  await runs.activate([original, closing]);
  expect(await runs.list()).toEqual({
    workflows: [
      { name: "booking", fields: null },
      { name: "closing", fields: null },
    ],
    runs: [],
  });
  const input = { guest: "Robin Cooper", places: 4, paid: false };
  const first = await runs.start({ name: "booking", key: "bay-1", input });
  const second = await runs.start({ name: "booking", key: "bay-2", input });
  await runs.start({ name: "closing", key: "spring", input: { dates: ["2026-03-21"] } });
  const decision = { type: "staff-decision", payload: { approved: true, note: "Robin called" } };
  await runs.signal(second.id, decision);
  host.statusAtHost = "complete";
  await runs.inspect(first.id);

  const report = await runs.list();
  expect(report.runs.map(({ key }) => key)).toEqual(["spring", "bay-2", "bay-1"]);
  expect(report.workflows).toEqual([
    {
      name: "booking",
      fields: [
        { name: "guest", kind: "text" },
        { name: "paid", kind: "boolean" },
        { name: "places", kind: "number" },
      ],
    },
    { name: "closing", fields: null },
  ]);
  expect(report.runs[2]).toMatchObject({ status: "complete", startedAt: expect.any(Number) });
  expect((await runs.list({ state: "ended" })).runs.map(({ key }) => key)).toEqual(["bay-1"]);
  expect((await runs.list({ state: "open", before: second.id })).runs).toEqual([]);
  expect((await runs.list({ before: second.id })).runs.map(({ key }) => key)).toEqual(["bay-1"]);
  const detail = await runs.inspect(second.id);
  expect(detail).toMatchObject({
    signals: [{ type: "staff-decision", delivered: true }],
    knownSignals: [
      {
        type: "staff-decision",
        fields: [
          { name: "approved", kind: "boolean" },
          { name: "note", kind: "text" },
        ],
      },
    ],
  });
  expect(await runs.inspect(first.id)).toMatchObject({ signals: [] });
  expect(JSON.stringify([report, detail])).not.toContain("Robin");
  host.statusAtHost = "errored";
  await runs.start({ name: "booking", key: "mistake", input: {} });
  expect((await runs.list()).workflows).toEqual(report.workflows);
  const other = await open(host, "preview-trails");
  expect(await other.list()).toEqual({ workflows: [], runs: [] });
  expect((await other.list({ before: first.id })).runs).toEqual([]);
});

it("keeps runs saved before start times were recorded", async () => {
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE workflow_runs (
      environment TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, business_key TEXT NOT NULL,
      revision TEXT NOT NULL, sdk TEXT NOT NULL, input TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', issue TEXT, checked_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (environment, id), UNIQUE (environment, name, business_key)) STRICT`),
    env.DB.prepare(`INSERT INTO workflow_runs
      (environment, id, name, business_key, revision, sdk, input, status)
      VALUES ('production-trails', ?, 'booking', 'bay-1', ?, 'modules-v2', '{}', 'complete')`).bind(
      crypto.randomUUID(),
      original.revision,
    ),
  ]);
  const runs = await open(new Engine());
  await runs.initialize();
  expect((await runs.list()).runs).toMatchObject([{ key: "bay-1", startedAt: null }]);
});
