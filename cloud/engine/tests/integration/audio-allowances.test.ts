import type { SearchEdit, SearchRequest } from "@repo/cloud-projects";
import { minute } from "@repo/definition/time";
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const midnight = Date.UTC(2040, 0, 2);
const now = midnight + minute;
const tomorrow = Date.UTC(2040, 0, 3);
const admin = { accountId: crypto.randomUUID(), grant: crypto.randomUUID() };
const owner = {
  projectId: crypto.randomUUID(),
  organizationId: crypto.randomUUID(),
  ownership: 0,
  since: new Date(midnight),
};
const other = { ...owner, projectId: crypto.randomUUID() };
const sites = [owner, other];
const engine = exports.default;
const controls = (request: SearchRequest, inventory = sites) =>
  engine.audioAllowances(admin, inventory, request, async () => true);
const read = () => controls({ kind: "read" });

async function change(edit: SearchEdit) {
  const current = await read();
  expect.assert(current.kind === "current");
  const review = await controls({
    kind: "review",
    revision: current.revision,
    edit,
    reason: "Choir recordings",
  });
  expect.assert(review.kind === "review");
  expect(await controls({ kind: "apply", token: review.token })).toMatchObject({ kind: "applied" });
}

const listen = async (
  seconds: number,
  project = owner,
  start = async () => {},
  deadline = Date.now() + minute,
) =>
  exports.HostedAudio({ props: { projectId: project.projectId } }).submit(seconds, deadline, start);

beforeEach(async () => {
  vi.spyOn(Date, "now").mockReturnValue(now);
  for (const site of sites) await engine.updateUsageOwner(site, { kind: "register" });
});
afterEach(() => {
  vi.restoreAllMocks();
});

it("admits only one whole piece across sites and keeps a lost reply charged after restart", async () => {
  expect(await read()).toMatchObject({
    policy: { site: 36_000, organization: null, installation: null },
  });
  await change({ kind: "defaults", site: 90, organization: 100, installation: 100 });
  const submitted: number[] = [];
  const start = async () => {
    submitted.push(90);
    throw new Error("Lost reply");
  };
  const result = await Promise.allSettled(sites.map((site) => listen(90, site, start)));
  expect(submitted).toEqual([90]);
  expect(result).toContainEqual({ status: "fulfilled", value: { kind: "wait", roomAt: tomorrow } });
  const usage = env.USAGE.getByName("installation");
  await expect(runInDurableObject(usage, (_, state) => state.abort("Restart"))).rejects.toThrow(
    "Restart",
  );
  expect(await listen(11, other)).toEqual({ kind: "wait", roomAt: tomorrow });
  expect(await read()).toMatchObject({ installation: { used: 90, refused: 2 } });
  expect((await engine.audioWarnings())[0]).toMatchObject({ installation: "near" });
  const reports = await engine.readSiteUsage(sites, 1);
  expect(reports.flatMap(({ report }) => report.meters)).toMatchObject([
    { meter: "audio.submitted", today: { total: 90 } },
  ]);
  vi.mocked(Date.now).mockReturnValue(tomorrow);
  expect(await engine.audioWarnings()).toMatchObject([{ until: tomorrow, installation: "near" }]);
  expect(await listen(90)).toEqual({ kind: "started" });
  expect(await read()).toMatchObject({ installation: { used: 90, refused: 0 } });
});

it("stops during a transfer and carries only site and installation usage to the buyer", async () => {
  await change({ kind: "defaults", site: 100, organization: 90, installation: 110 });
  expect(await listen(90)).toEqual({ kind: "started" });
  const buyer = {
    ...owner,
    organizationId: crypto.randomUUID(),
    ownership: 1,
    since: new Date(now + 1),
  };
  const version = crypto.randomUUID();
  await engine.updateUsageOwner(owner, {
    kind: "pause",
    version,
    ownership: 1,
    organizationId: buyer.organizationId,
  });
  expect(await listen(1)).toEqual({ kind: "unavailable" });
  vi.mocked(Date.now).mockReturnValue(now + 1);
  await engine.updateUsageOwner(buyer, { kind: "finish", version });
  expect(await listen(11, buyer)).toMatchObject({ kind: "wait" });
  expect(await listen(10, buyer)).toEqual({ kind: "started" });
  expect(await listen(1, other)).toMatchObject({ kind: "wait" });
  expect(await engine.readSiteUsage([owner], 1)).toEqual([]);
  expect(await engine.readSiteUsage([buyer], 1)).toMatchObject([
    {
      audio: { used: null, refused: null, remaining: 0, limiting: ["site"] },
      report: { meters: [{ meter: "audio.submitted", today: { total: 10 } }] },
    },
  ]);
  expect(await controls({ kind: "read" }, [buyer, other])).toMatchObject({
    installation: { used: 100 },
    sites: [{ site: { used: 100 }, organization: { used: 10 } }, { organization: { used: 90 } }],
  });
});

it("preserves usage through a pause, expiry, reduction and undo", async () => {
  await change({ kind: "defaults", site: 100, organization: null, installation: null });
  await listen(80);
  await change({ kind: "exception", projectId: owner.projectId, limit: 0, expires: now + minute });
  expect(await listen(20)).toEqual({ kind: "wait", roomAt: now + minute });
  expect(await listen(21)).toEqual({ kind: "wait", roomAt: tomorrow });
  vi.mocked(Date.now).mockReturnValue(now + minute);
  expect((await engine.audioWarnings())[0]).toMatchObject({ sites: [{ site: "near" }] });
  await change({ kind: "defaults", site: 10, organization: null, installation: null });
  expect(await listen(20)).toEqual({ kind: "wait", roomAt: null });
  await change({ kind: "undo" });
  expect(await listen(20)).toEqual({ kind: "started" });
  expect((await engine.audioWarnings())[0]).toMatchObject({ sites: [{ site: "spent" }] });
  expect(await read()).toMatchObject({ installation: { used: 100, refused: 3 } });
});

it("never starts on an expired lease, unknown assignment or unavailable usage store", async () => {
  const submitted: number[] = [];
  const start = async () => {
    submitted.push(1);
  };
  expect(await listen(1, owner, start, now)).toEqual({ kind: "unavailable" });
  expect(await listen(1, { ...owner, projectId: crypto.randomUUID() }, start)).toEqual({
    kind: "unavailable",
  });
  const usage = env.USAGE.getByName("installation");
  await runInDurableObject(usage, (_, state) => {
    state.storage.sql.exec("ALTER TABLE pakshi_usage RENAME TO unavailable");
  });
  await expect(listen(1, owner, start)).rejects.toThrow("pakshi_usage");
  expect(submitted).toEqual([]);
  await runInDurableObject(usage, (_, state) => {
    state.storage.sql.exec("ALTER TABLE unavailable RENAME TO pakshi_usage");
  });
  expect(await listen(1, owner, start)).toEqual({ kind: "started" });
  expect(await read()).toMatchObject({ installation: { used: 1 } });
});

it("retains the installation ceiling across a restored assignment and rejects a stale review", async () => {
  await change({ kind: "defaults", site: null, organization: null, installation: 5 });
  const proposal = await controls({
    kind: "review",
    revision: 1,
    edit: { kind: "defaults", site: null, organization: null, installation: 4 },
    reason: "Leave one second for other work",
  });
  expect.assert(proposal.kind === "review");
  expect(await listen(5)).toEqual({ kind: "started" });
  expect(await controls({ kind: "apply", token: proposal.token })).toEqual({ kind: "stale" });
  await engine.suspendUnassigned(owner.projectId);
  expect(await listen(1)).toEqual({ kind: "unavailable" });
  await engine.updateUsageOwner(owner, { kind: "check" });
  expect(await listen(1)).toEqual({ kind: "wait", roomAt: tomorrow });
  await change({ kind: "exception", projectId: owner.projectId, limit: 100, expires: null });
  expect(await listen(1)).toEqual({ kind: "wait", roomAt: tomorrow });
  await change({ kind: "defaults", site: null, organization: null, installation: 6 });
  expect(await listen(1)).toEqual({ kind: "started" });
  expect(await read()).toMatchObject({ installation: { used: 6, refused: 2 } });
});
