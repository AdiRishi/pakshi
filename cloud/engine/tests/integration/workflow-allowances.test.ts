import type { WorkflowMeter, WorkflowService } from "@repo/cloud-contract/limits";
import type { SearchEdit, SearchRequest } from "@repo/cloud-projects";
import { minute } from "@repo/definition/time";
import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const now = Date.UTC(2040, 0, 2);
const admin = { accountId: crypto.randomUUID(), grant: crypto.randomUUID() };
const owner = {
  projectId: crypto.randomUUID(),
  organizationId: crypto.randomUUID(),
  ownership: 0,
  since: new Date(now),
};
const other = { ...owner, projectId: crypto.randomUUID() };
const sites = [owner, other];
const engine = exports.default;
const service: WorkflowService = exports.HostedWorkflows;
const request = (project = "walks") => ({
  project,
  previewId: null,
  token: crypto.randomUUID(),
  restart: false,
  existing: 0,
});
const controls = (meter: WorkflowMeter, input: SearchRequest) =>
  engine.workflowAllowances(meter, admin, sites, input, async () => true);
const read = (meter: WorkflowMeter) => controls(meter, { kind: "read" });

async function change(meter: WorkflowMeter, edit: SearchEdit) {
  const current = await read(meter);
  expect.assert(current.kind === "current");
  const review = await controls(meter, {
    kind: "review",
    revision: current.revision,
    edit,
    reason: "January trial",
  });
  expect.assert(review.kind === "review");
  expect(await controls(meter, { kind: "apply", token: review.token })).toMatchObject({
    kind: "applied",
  });
}

beforeEach(async () => {
  vi.spyOn(Date, "now").mockReturnValue(now);
  await engine.updateUsageOwner(owner, { kind: "register", name: "walks" });
  await engine.updateUsageOwner(other, { kind: "register", name: "songs" });
});
afterEach(() => {
  vi.restoreAllMocks();
});

it("charges one start for the last shared place and releases it exactly once", async () => {
  await change("open", { kind: "defaults", site: 2, organization: 2, installation: 1 });
  const attempts = [request(), request("songs")];
  const results = await Promise.all(attempts.map((one) => service.start(one)));
  expect([...results].sort()).toEqual(["full", "start"]);
  const started = attempts[results.indexOf("start")];
  expect.assert(started);
  expect(await service.start(started)).toBe("unavailable");
  expect(await read("starts")).toMatchObject({ installation: { used: 1 } });
  vi.spyOn(Date, "now").mockReturnValue(now + minute);
  expect(await service.start(request())).toBe("full");
  await service.end(started.token);
  expect(await service.start({ ...request(), restart: true })).toBe("start");
  await service.end(started.token);
  expect(await read("open")).toMatchObject({ installation: { used: 1 } });
  const [report] = await engine.readSiteUsage([owner], 1);
  expect(
    report?.report.meters.find((row) => row.meter === "workflow.restarted")?.today,
  ).toMatchObject({ total: 1 });
});

it("separates live runs from pooled previews and preserves attempts through an expired exception", async () => {
  await change("previewStarts", {
    kind: "exception",
    projectId: owner.projectId,
    limit: 1,
    expires: now + 1234,
  });
  const preview = () => ({ ...request(owner.projectId), previewId: crypto.randomUUID() });
  expect(await service.start(preview())).toBe("start");
  expect(await service.start(preview())).toBe("wait");
  expect(await service.start(request())).toBe("start");
  vi.spyOn(Date, "now").mockReturnValue(now + 1234);
  expect(await service.start(preview())).toBe("start");
  expect(await read("previewStarts")).toMatchObject({
    sites: [{ site: { used: 2, limit: 300 } }, { site: { used: 0 } }],
  });
  vi.spyOn(Date, "now").mockReturnValue(now + minute);
  expect(await engine.workflowWarnings()).toContainEqual(
    expect.objectContaining({
      meter: "previewStarts",
      until: now + minute,
      sites: [{ owner, site: "spent", organization: null }],
    }),
  );
  const [report] = await engine.readSiteUsage([owner], 1);
  expect(report?.previewChecks).toHaveLength(2);
});

it("holds starts during transfer and releases capacity against the original organization", async () => {
  const first = request();
  expect(await service.start(first)).toBe("start");
  const move = {
    kind: "pause",
    version: crypto.randomUUID(),
    organizationId: crypto.randomUUID(),
    ownership: 1,
  } as const;
  await engine.updateUsageOwner(owner, move);
  expect(await service.start(request())).toBe("unavailable");
  const next = {
    ...owner,
    organizationId: move.organizationId,
    ownership: 1,
    since: new Date(now + 1),
  };
  vi.spyOn(Date, "now").mockReturnValue(now + 1);
  await engine.updateUsageOwner(next, { kind: "finish", version: move.version });
  await service.end(first.token);
  const [report] = await engine.readSiteUsage([next], 1);
  expect(report?.report.meters).toEqual([]);
  expect(report?.workflows.find((row) => row.meter === "open")).toMatchObject({ remaining: 2000 });
  expect(
    await engine.workflowAllowances(
      "open",
      admin,
      [next, other],
      { kind: "read" },
      async () => true,
    ),
  ).toMatchObject({ sites: [{ organization: { used: 0 } }, { organization: { used: 0 } }] });
});

it("keeps Runtime job observations separate from live and preview workflows", async () => {
  const live = exports.HostedReporting({ props: { projectId: owner.projectId } });
  const previewId = "a".repeat(32);
  const preview = exports.HostedReporting({ props: { projectId: owner.projectId, previewId } });
  await live.record([{ kind: "jobs", at: now, amount: 3 }]);
  await preview.record([{ kind: "jobs", at: now, amount: 2 }]);
  const [report] = await engine.readSiteUsage([owner], 1);
  expect(report?.report.meters.find(({ meter }) => meter === "jobs.started")?.today).toMatchObject({
    total: 3,
  });
  expect(report?.previewChecks).toEqual([
    { previewId, meter: "jobs.started", label: "Runtime job attempts", total: 2 },
  ]);
  expect(await read("starts")).toMatchObject({ installation: { used: 0 } });
});

it("keeps existing commitments across lower limits and an undo without resetting starts", async () => {
  const first = request();
  expect(await service.start(first)).toBe("start");
  await change("open", { kind: "defaults", site: 0, installation: null, organization: null });
  expect(await service.start(request())).toBe("full");
  expect(await read("open")).toMatchObject({ installation: { used: 1 } });
  await change("open", { kind: "undo" });
  expect(await service.start(request())).toBe("start");
  expect(await read("starts")).toMatchObject({ installation: { used: 2 } });
  expect(await read("open")).toMatchObject({
    sites: [{ site: { limit: 2000, used: 2 } }, { site: { used: 0 } }],
  });
});

it("keeps a brief open-run peak for the notification job after the runs finish", async () => {
  await change("open", { kind: "defaults", site: 5, installation: null, organization: null });
  const burst = Array.from({ length: 5 }, () => request());
  await Promise.all(burst.map((one) => service.start(one)));
  await Promise.all(burst.map(({ token }) => service.end(token)));
  vi.spyOn(Date, "now").mockReturnValue(now + 5 * minute);
  expect(await engine.workflowWarnings()).toContainEqual(
    expect.objectContaining({
      meter: "open",
      sites: [{ owner, site: "spent", organization: null }],
    }),
  );
  expect(await read("open")).toMatchObject({ installation: { used: 0 } });
});
