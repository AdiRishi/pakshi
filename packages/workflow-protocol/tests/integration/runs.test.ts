import { env } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import type { WorkflowHost, WorkflowRun, WorkflowStatus } from "../../src/index.ts";
import {
  makeWorkflowRuns,
  WorkflowConflict,
  WorkflowInUse,
  WorkflowUnavailable,
} from "../../src/runtime.ts";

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
  statusAtHost: WorkflowStatus = "waiting";
  readonly instances = new Map<string, WorkflowRun>();

  async create(run: WorkflowRun) {
    if (this.offline) throw new Error("Internal host details");
    this.instances.set(run.id, run);
  }

  async status(run: WorkflowRun) {
    if (!this.instances.has(run.id)) throw new Error("Missing instance");
    return { status: this.statusAtHost };
  }

  async delete(run: WorkflowRun) {
    if (this.offline) throw new Error("Internal host details");
    this.instances.delete(run.id);
  }

  async send() {}
}

async function open(host: WorkflowHost, environment = "production-trails") {
  const runs = makeWorkflowRuns({
    db: env.DB,
    environment,
    host,
    sdks: new Set([original.sdk, updated.sdk]),
    connect: () => ({
      invoke: async () => null,
      request: async () => new Response(),
    }),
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

it("keeps matching keys private to each environment", async () => {
  const host = new Engine();
  const live = await open(host);
  const preview = await open(host, "preview-trails");
  await live.activate([original]);
  await preview.activate([original]);
  const run = await live.start(booking);
  expect((await preview.start(booking)).id).not.toBe(run.id);
  expect(await preview.signal(run.id, approval)).toBeNull();
  expect(await preview.inspect(run.id)).toBeNull();
  expect((await preview.list()).runs).toHaveLength(1);
  const pin = host.instances.get(run.id);
  assert(pin);
  await expect(preview.workflowInput(pin)).rejects.toThrow(WorkflowUnavailable);
  await expect(live.workflowInput({ ...pin, ...updated })).rejects.toThrow(WorkflowUnavailable);
  expect(await live.workflowInput(pin)).toEqual(booking.input);
});

it("refuses a delayed release after selecting a newer workflow", async () => {
  const runs = await open(new Engine());
  await runs.activate([original], [], { deployment: 1 });
  await runs.activate([updated], [], { deployment: 2 });
  await expect(runs.activate([original], [], { deployment: 1 })).rejects.toThrow(WorkflowInUse);
  expect(await runs.start(booking)).toMatchObject(updated);
});

it("lists open and ended runs with the names of their fields but none of the values", async () => {
  const host = new Engine();
  const runs = await open(host);
  await runs.activate([original]);
  const input = { guest: "Robin Cooper", places: 4 };
  const first = await runs.start({ name: "booking", key: "bay-1", input });
  const second = await runs.start({ name: "booking", key: "bay-2", input });
  await runs.signal(second.id, { type: "staff-decision", payload: { note: "Robin called" } });
  host.statusAtHost = "complete";
  await runs.inspect(first.id);

  const report = await runs.list();
  expect(report).toMatchObject({
    workflows: [
      {
        name: "booking",
        fields: [
          { name: "guest", kind: "text" },
          { name: "places", kind: "number" },
        ],
      },
    ],
    runs: [{ key: "bay-2" }, { key: "bay-1", status: "complete" }],
  });
  expect((await runs.list({ state: "ended" })).runs).toMatchObject([{ key: "bay-1" }]);
  const detail = await runs.inspect(second.id);
  expect(detail).toMatchObject({
    knownSignals: [{ type: "staff-decision", fields: [{ name: "note", kind: "text" }] }],
  });
  expect(JSON.stringify([report, detail])).not.toContain("Robin");
});

it("deletes what an ended run knows and keeps only its reference", async () => {
  const host = new Engine();
  const runs = await open(host);
  await runs.activate([original]);
  const { id } = await runs.start(booking);
  await runs.signal(id, approval);
  await expect(runs.remove(id)).rejects.toThrow(WorkflowConflict);
  host.statusAtHost = "complete";
  expect(await runs.inspect(id)).toMatchObject({ status: "complete" });

  host.offline = true;
  await expect(runs.remove(id)).rejects.toThrow("Internal host details");
  expect(await runs.inspect(id)).toMatchObject({ status: "complete" });
  host.offline = false;
  expect(await runs.remove(id)).toBe(true);
  expect(host.instances.size).toBe(0);
  expect(await runs.inspect(id)).toBeNull();
  const stored = await env.DB.batch(
    ["workflow_runs", "workflow_signals", "workflow_outputs"].map((table) =>
      env.DB.prepare(`SELECT * FROM ${table}`),
    ),
  );
  const text = JSON.stringify(stored.map(({ results }) => results));
  expect(text).toContain(booking.key);
  expect(text).not.toContain("Bay");
  expect(text).not.toContain("dec-8");
  await expect(runs.start(booking)).rejects.toThrow("Staff deleted the run with this reference");
});
