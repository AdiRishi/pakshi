import type { SearchEdit, SearchRequest } from "@repo/cloud-projects";
import { day } from "@repo/definition/time";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const now = Date.UTC(2040, 0, 2);
const admin = { accountId: crypto.randomUUID(), grant: crypto.randomUUID() };
const owner = {
  projectId: crypto.randomUUID(),
  organizationId: crypto.randomUUID(),
  ownership: 0,
  since: new Date(now - day),
};
const other = { ...owner, projectId: crypto.randomUUID() };
const sites = [owner, other];
const engine = exports.default;
const controls = (request: SearchRequest, inventory = sites) =>
  engine.storageAllowances(admin, inventory, request, async () => true);

const storage = (projectId: string, previewId: string | null = null) =>
  exports.HostedStorage({ props: { projectId, ...(previewId && { previewId }) } });
async function bucket(projectId: string, previewId: string | null = null) {
  const service = storage(projectId, previewId);
  await service.reconcile({
    revision: await service.revision(),
    after: "",
    through: null,
    files: [],
  });
  return service;
}

async function change(edit: SearchEdit, inventory = sites) {
  const current = await controls({ kind: "read" }, inventory);
  expect.assert(current.kind === "current");
  const review = await controls(
    { kind: "review", revision: current.revision, edit, reason: "Storage trial" },
    inventory,
  );
  expect.assert(review.kind === "review");
  expect(await controls({ kind: "apply", token: review.token }, inventory)).toMatchObject({
    kind: "applied",
  });
}

beforeEach(async () => {
  vi.spyOn(Date, "now").mockReturnValue(now);
  for (const site of sites) await engine.updateUsageOwner(site, { kind: "register" });
});
afterEach(() => {
  vi.restoreAllMocks();
});

it("lets only one site reserve the final bytes and counts only the retained file", async () => {
  await change({ kind: "defaults", site: null, previews: 4, organization: null, installation: 10 });
  const [first, second] = await Promise.all([bucket(owner.projectId), bucket(other.projectId)]);
  const id = crypto.randomUUID();
  const decisions = await Promise.all([first.reserve(id, 10), second.reserve(id, 10)]);
  expect(decisions.toSorted()).toEqual(["full", "reserved"]);
  const winner = decisions[0] === "reserved" ? first : second;
  expect(await winner.reserve(id, 10)).toBe("reserved");
  expect(await winner.reserve(id, 9)).toBe("conflict");
  expect(await controls({ kind: "read" })).toMatchObject({
    installation: { used: 0, reserved: 10, remaining: 0, refused: 1 },
  });
  await winner.retain(id, 8);
  await winner.retain(id, 8);
  expect(await controls({ kind: "read" })).toMatchObject({
    installation: { used: 8, reserved: 0, remaining: 2 },
  });
  expect(await engine.storageWarnings()).toMatchObject({ installation: "near" });
  await winner.release([id]);
  await winner.release([id]);
  expect(await controls({ kind: "read" })).toMatchObject({
    installation: { used: 0, reserved: 0, remaining: 10 },
  });
});

it("pools previews and counts them toward the same organization and installation", async () => {
  await change({ kind: "defaults", site: 2, previews: 5, organization: 6, installation: 10 });
  const live = await bucket(owner.projectId);
  const a = await bucket(owner.projectId, "a");
  const b = await bucket(owner.projectId, "b");
  const neighbor = await bucket(other.projectId);
  expect(await a.reserve("photo", 4)).toBe("reserved");
  expect(await b.reserve("photo", 2)).toBe("full");
  expect(await b.reserve("photo", 1)).toBe("reserved");
  expect(await neighbor.reserve("film", 2)).toBe("full");
  await a.retain("photo", 4);
  expect(await live.reserve("film", 1)).toBe("reserved");
  expect(await engine.storageWarnings()).toMatchObject({
    previews: [{ owner, site: "spent" }],
    sites: [{ organization: "spent" }, { organization: "spent" }],
  });
  expect(await engine.readSiteUsage([owner], 1)).toMatchObject([
    {
      storage: [
        { preview: false, used: 0, reserved: 1, limit: 2, remaining: 0 },
        { preview: true, used: 4, reserved: 1, limit: 5, remaining: 0 },
      ],
    },
  ]);
  await a.release(["photo"]);
  expect(await neighbor.reserve("film", 2)).toBe("reserved");
});

it("repairs a lost finish and an abandoned reservation without erasing concurrent work", async () => {
  const service = storage(owner.projectId);
  expect(await service.reserve("upload", 5)).toBe("inventory");
  const page = { after: "", through: null, files: [{ id: "former", bytes: 3 }] };
  await service.reconcile({ ...page, revision: await service.revision() });
  const revision = await service.revision();
  expect(await service.reserve("upload", 5)).toBe("reserved");
  expect(await service.reserve("lost", 4)).toBe("reserved");
  expect(await service.reconcile({ ...page, revision })).toBeNull();
  const audit = async () =>
    service.reconcile({
      ...page,
      revision: await service.revision(),
      files: [{ id: "upload", bytes: 4 }],
    });
  await audit();
  expect(await controls({ kind: "read" })).toMatchObject({
    installation: { used: 4, reserved: 4 },
  });
  vi.spyOn(Date, "now").mockReturnValue(now + 7 * day);
  await audit();
  expect(await controls({ kind: "read" })).toMatchObject({
    installation: { used: 4, reserved: 0 },
  });
});

it("holds a prior owner's commitment across transfer, policy edits and calendar windows", async () => {
  await change({ kind: "defaults", site: 8, previews: 2, organization: 8, installation: null });
  const live = await bucket(owner.projectId);
  const second = await bucket(other.projectId);
  expect(await live.reserve("before", 8)).toBe("reserved");
  expect(await live.reserve("former", 1)).toBe("full");
  const move = {
    kind: "pause",
    version: crypto.randomUUID(),
    ownership: 1,
    organizationId: crypto.randomUUID(),
  } as const;
  const since = await engine.updateUsageOwner(owner, move);
  expect.assert(since !== null);
  expect(await live.reserve("during", 1)).toBe("unavailable");
  const next = {
    projectId: owner.projectId,
    organizationId: move.organizationId,
    ownership: 1,
    since: new Date(since),
  };
  vi.spyOn(Date, "now").mockReturnValue(now + 31 * day);
  await engine.updateUsageOwner(next, { kind: "finish", version: move.version });
  await change({ kind: "defaults", site: 4, previews: 2, organization: 8, installation: null }, [
    next,
    other,
  ]);
  const [initial] = await engine.readSiteUsage([next], 1);
  expect(initial?.storage).toMatchObject([{ refused: 0 }, { refused: 0 }]);
  await live.retain("before", 7);
  expect(await live.reserve("after", 1)).toBe("full");
  expect(await second.reserve("after", 2)).toBe("full");
  expect(await engine.readSiteUsage([owner], 1)).toEqual([]);
  expect(await engine.readSiteUsage([next], 1)).toMatchObject([
    {
      storage: [
        { preview: false, refused: 1 },
        { preview: true, refused: 0 },
      ],
    },
  ]);
  expect(await controls({ kind: "read" }, [next, other])).toMatchObject({
    installation: { refused: 3 },
  });
  await live.release(["before"]);
  expect(await second.reserve("after", 2)).toBe("reserved");
});

it("reports separate inventory samples and returns a preview's space only when its bucket is gone", async () => {
  await change({
    kind: "defaults",
    site: null,
    previews: 10,
    organization: null,
    installation: 10,
  });
  const base = "projects/" + owner.projectId + "/";
  await env.BUILDS.put(base + "files/hash", "code");
  await env.BUILDS.put(base + "builds/id.json", "{}");
  await env.BUILDS.put(base + "secrets", "excluded");
  await env.BUILDS.put("projects/" + other.projectId + "/files/hash", "excluded");
  const live = await bucket(owner.projectId);
  const preview = await bucket(owner.projectId, "draft");
  expect(await live.reserve("first", 4)).toBe("reserved");
  await live.retain("first", 3);
  await live.observe({ variants: 2, database: 8192, backups: 20 });
  expect(await preview.reserve("photo", 7)).toBe("reserved");
  await preview.retain("photo", 7);
  expect(await live.reserve("second", 1)).toBe("full");
  const [reading] = await engine.readSiteUsage([owner], 1);
  expect.assert(reading);
  expect(reading.previewStorage).toContainEqual(
    expect.objectContaining({ previewId: "draft", meter: "files.stored", bytes: 7 }),
  );
  const sizes = Object.fromEntries(
    reading.report.meters.map(({ meter, today }) => [meter, "current" in today && today.current]),
  );
  expect(sizes).toMatchObject({
    "builds.stored": 6,
    "files.stored": 3,
    "files.reserved": 0,
    "files.variants": 2,
    "backups.stored": 20,
    "database.stored": 8192,
  });
  const installation = env.USAGE.getByName("installation");
  const removed = { projectId: owner.projectId, previewId: "draft" };
  await installation.closeBucket(removed);
  await installation.closeBucket(removed);
  expect(await preview.reserve("new", 1)).toBe("unavailable");
  expect(await live.reserve("second", 7)).toBe("reserved");
});

it("ignores an outdated authorization and expires a storage exception without a capacity reset", async () => {
  const live = await bucket(owner.projectId);
  const exception = {
    kind: "exception",
    projectId: owner.projectId,
    limit: 2,
    previews: 0,
    expires: now + day,
  } as const;
  await change(exception);
  expect(await live.reserve("upload", 2)).toBe("reserved");
  expect(await live.reserve("more", 1)).toBe("full");
  await expect(
    engine.storageAllowances(admin, sites, { kind: "read" }, async () => false),
  ).resolves.toEqual({ kind: "stale" });
  vi.spyOn(Date, "now").mockReturnValue(now + day);
  expect(await live.reserve("more", 1)).toBe("reserved");
  expect(await controls({ kind: "read" })).toMatchObject({
    installation: { reserved: 3, used: 0 },
  });
});

it("reconciles adjacent R2 pages without double charging or dropping later originals", async () => {
  const live = await bucket(owner.projectId);
  await live.reserve("z", 7);
  await live.retain("z", 6);
  const partial = { after: "", through: "m/320", files: [{ id: "m", bytes: 8 }] };
  const revision = await live.reconcile({ ...partial, revision: await live.revision() });
  expect.assert(revision !== null);
  expect(await controls({ kind: "read" })).toMatchObject({ installation: { used: 14 } });
  await live.reconcile({ revision, after: "m/320", through: null, files: [{ id: "z", bytes: 6 }] });
  expect(await controls({ kind: "read" })).toMatchObject({ installation: { used: 14 } });
});
