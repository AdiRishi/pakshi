import type { SearchRequest, SearchEdit, UsageOwner } from "@repo/cloud-projects";
import { day, minute } from "@repo/definition/time";
import { Database } from "@repo/module/runtime";
import { readUsage, recordPrice, recordRequest, recordUsage } from "@repo/module/usage";
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const midnight = Date.UTC(2040, 0, 2);
const owner = {
  projectId: crypto.randomUUID(),
  organizationId: crypto.randomUUID(),
  ownership: 0,
  since: new Date(midnight - 1000),
};
const move = {
  kind: "pause",
  version: crypto.randomUUID(),
  organizationId: crypto.randomUUID(),
  ownership: 2,
} as const;
const update = exports.default;
const register = (who: UsageOwner) => update.updateUsageOwner(who, { kind: "register" });
const service = (projectId = owner.projectId) =>
  exports.HostedSearch({ props: { projectId, index: `try-${projectId}-search-1` } });
const installation = () => env.USAGE.getByName("installation");
/** What is charged to an owner, also one who has given the site away since. */
const report = (who: UsageOwner, until = midnight + day, since = midnight) =>
  runInDurableObject(installation(), (_, { storage }) => {
    const scope = { ...who, installation: env.INSTALLATION.prefix, previewId: null };
    const start = Math.max(since, who.since.getTime());
    const read = readUsage("search.remote", [{ scope, producer: "search", since: start, until }]);
    return Effect.runPromise(Effect.provide(read, Database.layer(storage)));
  });
const query = { query: "rain" };
const search = async (deadline = Date.now() + 2000) => service().search(query, deadline);
const page = { search_query: "rain", chunks: [] };

function bind(search: AiSearchInstance["search"]) {
  const starts: string[] = [];
  Object.assign(env, {
    INDEXES: {
      get(index: string) {
        return {
          search(input: AiSearchSearchRequest) {
            starts.push(index);
            return search(input);
          },
        };
      },
    },
  });
  return starts;
}

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(midnight);
});
afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(env, "INDEXES");
});

it("keeps a slow page with its owner while a transfer and another site's search complete", async () => {
  const other = { ...owner, projectId: crypto.randomUUID() };
  const reply = Promise.withResolvers<AiSearchSearchResponse>();

  const starts = bind(async () => {
    return starts.length === 1 ? reply.promise : page;
  });
  await register(owner);
  await register(other);
  const original = search();
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  expect(await service(other.projectId).search(query, midnight + 2000)).toEqual(page);
  expect(await update.updateUsageOwner(owner, move)).toBe(midnight + 1);
  expect(await update.updateUsageOwner(owner, move)).toBe(midnight + 1);
  expect(await search()).toBeNull();
  const next = {
    ...owner,
    organizationId: move.organizationId,
    ownership: move.ownership,
    since: new Date(midnight + 1),
  };
  const resume = { kind: "finish", version: move.version } as const;
  expect(await update.updateUsageOwner({ ...next, since: new Date(midnight) }, resume)).toBeNull();
  expect(await update.updateUsageOwner(next, resume)).toBe(midnight + 1);
  expect(await update.updateUsageOwner(next, resume)).toBe(midnight + 1);
  expect(await register(owner)).toBeNull();
  vi.mocked(Date.now).mockReturnValue(midnight + 1);
  expect(await search()).toEqual(page);
  reply.resolve(page);
  expect(await original).toEqual(page);
  expect(starts).toEqual([
    `try-${owner.projectId}-search-1`,
    `try-${other.projectId}-search-1`,
    `try-${owner.projectId}-search-1`,
  ]);
  expect(await report(owner, midnight + 1)).toMatchObject({ total: 1, sourceVersion: 1 });
  expect(await report(next)).toMatchObject({ total: 1, sourceVersion: 1 });
  expect(await report(other)).toMatchObject({ total: 1 });
});

it("starts nothing after a move until the buyer's period begins, so the last moment stays the seller's", async () => {
  const starts = bind(async () => page);
  await register(owner);
  expect(await search()).toEqual(page);
  const since = await update.updateUsageOwner(owner, move);
  expect.assert(since !== null);
  const buyer = {
    projectId: owner.projectId,
    organizationId: move.organizationId,
    ownership: move.ownership,
    since: new Date(since),
  };
  await update.updateUsageOwner(buyer, { kind: "finish", version: move.version });
  expect(await search()).toBeNull();
  expect(starts).toHaveLength(1);
  vi.mocked(Date.now).mockReturnValue(since);
  expect(await search()).toEqual(page);
  expect(await report(owner, since)).toMatchObject({ total: 1 });
  expect(await report(buyer)).toMatchObject({ total: 1 });
});

it("refuses late and disputed work, and counts failed starts and real retries across restart", async () => {
  const starts = bind(async () => {
    throw new Error("Provider lost the reply");
  });

  expect(await search()).toBeNull();
  await register(owner);
  expect(await search(midnight)).toBeNull();
  expect(await report(owner)).toMatchObject({ total: null });
  await expect(search()).rejects.toThrow("Provider lost");
  await update.updateUsageOwner(owner, move);
  await expect(
    runInDurableObject(installation(), (_, state) => state.abort("Restart")),
  ).rejects.toThrow("Restart");
  vi.mocked(Date.now).mockReturnValue(midnight + minute + 1);
  expect(await search()).toBeNull();
  expect(await update.pausedTransfers()).toMatchObject([
    { projectId: owner.projectId, version: move.version },
  ]);
  expect(
    await update.updateUsageOwner(owner, { kind: "finish", version: crypto.randomUUID() }),
  ).toBeNull();
  expect(await search()).toBeNull();
  await update.updateUsageOwner(owner, { kind: "finish", version: move.version });
  await expect(search()).rejects.toThrow("Provider lost");
  await update.updateUsageOwner({ ...owner, since: new Date(midnight) }, { kind: "check" });
  expect(await search()).toBeNull();
  expect(await register(owner)).toBeNull();
  await update.updateUsageOwner(owner, { kind: "check" });
  await update.updateUsageOwner(owner, { kind: "retire" });
  expect(await register(owner)).toBeNull();
  expect(await search()).toBeNull();
  expect(starts).toHaveLength(2);
  expect(await report(owner)).toMatchObject({ total: 2, sourceVersion: 2, coverage: "partial" });
});

it("keeps concurrent starts on the bound index and splits the UTC day", async () => {
  const starts = bind(async () => page);
  await register(owner);
  const tomorrow = midnight + day;
  vi.mocked(Date.now).mockReturnValue(tomorrow - 1);
  const input = { ...query, projectId: crypto.randomUUID(), index: "another-site", ownership: 12 };
  const request = () => service().search(input, tomorrow + 1000);
  expect(await Promise.all([request(), request()])).toEqual([page, page]);
  vi.mocked(Date.now).mockReturnValue(tomorrow);
  expect(await request()).toEqual(page);
  expect(new Set(starts)).toEqual(new Set([`try-${owner.projectId}-search-1`]));
  expect(await report(owner)).toMatchObject({ total: 2, sourceVersion: 2 });
  expect(await report(owner, tomorrow + 1, tomorrow)).toMatchObject({
    total: 1,
    sourceVersion: 1,
  });
});

it("retires a disputed project once and keeps the last start with its original owner", async () => {
  bind(async () => page);
  await register(owner);
  expect(await search()).toEqual(page);
  const restored = { ...owner, organizationId: crypto.randomUUID() };
  expect(await update.updateUsageOwner(restored, { kind: "check" })).toBeNull();
  expect(await search()).toBeNull();
  const retire = () => update.updateUsageOwner(restored, { kind: "retire" });
  expect(await retire()).toBe(midnight + 1);
  expect(await retire()).toBe(midnight + 1);
  expect(await update.updateUsageOwner(owner, { kind: "check" })).toBeNull();
  expect(await search()).toBeNull();
  expect(await report(owner)).toMatchObject({ total: 1, sourceVersion: 1 });
  expect(await report(restored)).toMatchObject({ total: null });
});

it("compares recorded days only for the active assignment and ages only open readings", async () => {
  bind(async () => page);
  const previous = Date.UTC(2039, 11, 31);
  const latest = Date.UTC(2040, 0, 1);
  const original = { ...owner, since: new Date(previous) };
  const quiet = { ...owner, projectId: crypto.randomUUID() };
  await register(original);
  await register(quiet);
  for (const at of [previous, latest, latest, midnight]) {
    vi.mocked(Date.now).mockReturnValue(at);
    await search();
  }
  vi.mocked(Date.now).mockReturnValue(Date.UTC(2040, 0, 2, 2));
  const read = (who: UsageOwner) => update.readSiteUsage([who], 1);
  const reports = await update.readSiteUsage([original, quiet], 1);
  expect(reports).toMatchObject([
    {
      projectId: original.projectId,
      report: {
        meters: [
          {
            meter: "search.remote",
            today: { total: 1, coverage: "partial", stale: true, estimate: null },
            latestCompleted: { total: 2, coverage: "partial", stale: false },
            previousCompleted: { total: 1, coverage: "partial", stale: false },
            change: null,
          },
        ],
      },
    },
    { projectId: quiet.projectId, report: { meters: [] } },
  ]);
  expect(await read(owner)).toEqual([]);
  expect(await read({ ...original, organizationId: quiet.projectId })).toEqual([]);
  await update.updateUsageOwner(original, move);
  expect(await read(original)).toEqual([]);
  const next = {
    ...owner,
    ownership: move.ownership,
    organizationId: move.organizationId,
    since: new Date(midnight + 1),
  };
  await update.updateUsageOwner(next, { kind: "finish", version: move.version });
  await search();
  expect(await read(original)).toEqual([]);
  expect(await read(next)).toMatchObject([
    {
      report: {
        meters: [
          {
            today: { total: 1 },
            latestCompleted: { total: null },
            previousCompleted: { total: null },
          },
        ],
      },
    },
  ]);
  await update.suspendUnassigned(next.projectId);
  expect(await read(next)).toEqual([]);
});

it("prices another site meter without counting a preview or a day before ownership", async () => {
  const since = Date.UTC(2040, 0, 1);
  const current = { ...owner, since: new Date(since) };
  await register(current);
  await runInDurableObject(installation(), (_, state) => {
    const seed = Effect.gen(function* () {
      yield* recordPrice({
        meter: "audio.submitted",
        unit: "seconds",
        version: "trial",
        currency: "USD",
        effectiveAt: since,
        perUnit: "0.0025",
      });
      for (const previewId of [null, "review"]) {
        const scope = {
          installation: env.INSTALLATION.prefix,
          projectId: owner.projectId,
          organizationId: owner.organizationId,
          ownership: 0,
          previewId,
        };
        yield* recordUsage(
          { scope, producer: "transcription", since, until: midnight },
          {
            meter: "audio.submitted",
            unit: "seconds",
            version: 1,
            observedAt: midnight,
            coverage: "complete",
            total: previewId ? 120 : 90,
          },
        );
      }
    });
    return Effect.runPromise(Effect.provide(seed, Database.layer(state.storage)));
  });
  const [site] = await update.readSiteUsage([current], 1);
  expect(site?.report.meters).toMatchObject([
    {
      meter: "audio.submitted",
      unit: "seconds",
      latestCompleted: { total: 90, estimate: { amount: "0.225", currency: "USD" } },
      previousCompleted: { total: null },
      today: { total: null },
    },
  ]);
  const [longer] = await update.readSiteUsage([current], 31);
  expect(longer?.report.meters).toMatchObject([
    {
      latestCompleted: { total: 90, coverage: "partial", estimate: null },
    },
  ]);
});

const admin = { accountId: crypto.randomUUID(), grant: crypto.randomUUID() };
const other = { ...owner, projectId: crypto.randomUUID() };
const sites = [owner, other];
const authorized = async () => true;
const controls = (request: SearchRequest, inventory = sites) =>
  update.searchAllowances(admin, inventory, request, authorized);

async function setLimits(edit: SearchEdit, inventory = sites) {
  const current = await controls({ kind: "read" }, inventory);
  expect.assert(current.kind === "current");
  const review = await controls(
    {
      kind: "review",
      revision: current.revision,
      edit,
      reason: "Peak sale",
    },
    inventory,
  );
  expect.assert(review.kind === "review");
  const apply = () => controls({ kind: "apply", token: review.token }, inventory);
  const result = await apply();
  expect(result).toMatchObject({ kind: "applied", revision: current.revision + 1 });
  expect(await apply()).toEqual(result);
}

it("admits just one site to the last installation page and keeps the charge after a lost reply", async () => {
  const starts = bind(async () => {
    throw new Error("Provider lost the page");
  });
  await register(owner);
  await register(other);
  await setLimits({ kind: "defaults", installation: 1, organization: 2, site: 1 });
  const results = await Promise.allSettled(
    sites.map(async ({ projectId }) => service(projectId).search(query, midnight + 2000)),
  );
  expect(results).toContainEqual({ status: "fulfilled", value: null });
  expect(results.filter(({ status }) => status === "rejected")).toHaveLength(1);
  expect(starts).toHaveLength(1);
  await expect(
    runInDurableObject(installation(), (_, state) => state.abort("Restart")),
  ).rejects.toThrow("Restart");
  expect(await search()).toBeNull();
  expect(await controls({ kind: "read" })).toMatchObject({
    revision: 1,
    installation: { used: 1, refused: 2, remaining: 0 },
    sites: [{ remaining: 0 }, { remaining: 0 }],
  });
  expect(starts).toHaveLength(1);
});

it("keeps the site and installation spend on a move and leaves the previous pool exhausted", async () => {
  const starts = bind(async () => page);
  await register(owner);
  await register(other);
  await setLimits({ kind: "defaults", installation: 2, organization: 1, site: 1 });
  expect(await search()).toEqual(page);
  expect(await service(other.projectId).search(query, midnight + 2000)).toBeNull();
  await update.updateUsageOwner(owner, move);
  expect(await search()).toBeNull();
  const next = {
    ...owner,
    organizationId: move.organizationId,
    ownership: move.ownership,
    since: new Date(midnight + 1),
  };
  await update.updateUsageOwner(next, { kind: "finish", version: move.version });
  vi.mocked(Date.now).mockReturnValue(midnight + 1);
  const moved = [next, other];
  expect(await search()).toBeNull();
  expect(await controls({ kind: "read" }, moved)).toMatchObject({
    installation: { used: 1, remaining: 1 },
    sites: [
      { site: { used: 1 }, organization: { used: 0 }, remaining: 0 },
      { site: { used: 0 }, organization: { used: 1 }, remaining: 0 },
    ],
  });
  await setLimits(
    { kind: "exception", projectId: owner.projectId, limit: 3, expires: null },
    moved,
  );
  expect(await search()).toEqual(page);
  await setLimits({ kind: "defaults", installation: 2, organization: 5, site: 4 }, moved);
  expect(await search()).toBeNull();
  expect(await controls({ kind: "read" }, moved)).toMatchObject({
    installation: { used: 2, remaining: 0 },
    sites: [{ site: { remaining: 1 }, remaining: 0 }, { remaining: 0 }],
  });
  const back = {
    ...move,
    organizationId: owner.organizationId,
    ownership: 3,
    version: crypto.randomUUID(),
  };
  await update.updateUsageOwner(next, back);
  const returned = { ...owner, ownership: 3, since: new Date(midnight + 2) };
  await update.updateUsageOwner(returned, { kind: "finish", version: back.version });
  vi.mocked(Date.now).mockReturnValue(midnight + 2);
  await setLimits({ kind: "defaults", installation: 3, organization: 1, site: 4 }, [
    returned,
    other,
  ]);
  expect(await search()).toBeNull();
  expect(starts).toHaveLength(2);
});

it("carries daily totals into the first policy, expires a grant and resets at UTC month start", async () => {
  const starts = bind(async () => page);
  await register(owner);
  await runInDurableObject(installation(), (_, state) => {
    recordRequest("search.remote", state.storage.sql, midnight, {
      scope: {
        installation: "try",
        projectId: owner.projectId,
        organizationId: owner.organizationId,
        ownership: 0,
        previewId: null,
      },
      since: owner.since.getTime(),
    });
  });
  await setLimits({ kind: "defaults", installation: 5, organization: 4, site: 1 });
  expect(await search()).toBeNull();
  await setLimits({
    kind: "exception",
    projectId: owner.projectId,
    limit: null,
    expires: midnight + 1,
  });
  expect(await search()).toEqual(page);
  vi.mocked(Date.now).mockReturnValue(midnight + 1);
  expect(await search()).toBeNull();
  const february = Date.UTC(2040, 1, 1);
  expect(await controls({ kind: "read" })).toMatchObject({
    until: february,
    policy: { exceptions: [] },
    installation: { used: 2, refused: 2 },
    sites: [{ site: { used: 2, remaining: 0 }, organization: { used: 2 } }, { remaining: 1 }],
  });
  vi.mocked(Date.now).mockReturnValue(february);
  expect(await search()).toEqual(page);
  expect(await controls({ kind: "read" })).toMatchObject({
    until: Date.UTC(2040, 2, 1),
    installation: { used: 1, refused: 0 },
    sites: [{ remaining: 0 }, { remaining: 1 }],
  });
  expect(starts).toHaveLength(2);
});

it("rolls back a start when usage storage fails before dispatch", async () => {
  const starts = bind(async () => page);
  await register(owner);
  await setLimits({ kind: "defaults", installation: 1, organization: null, site: null });
  await runInDurableObject(installation(), (_, state) => {
    state.storage.sql.exec("ALTER TABLE pakshi_usage RENAME TO unavailable");
  });
  await expect(search()).rejects.toThrow("pakshi_usage");
  expect(starts).toEqual([]);
  await runInDurableObject(installation(), (_, state) => {
    state.storage.sql.exec("ALTER TABLE unavailable RENAME TO pakshi_usage");
  });
  expect(await search()).toEqual(page);
  expect(await search()).toBeNull();
  expect(starts).toHaveLength(1);
});

it("rejects a review after a new exhaustion, transfer or revision, and checks undo again", async () => {
  bind(async () => page);
  await register(owner);
  const request = {
    kind: "review",
    reason: "Sale",
    revision: 0,
    edit: { kind: "defaults", site: 1, organization: null, installation: null },
  } as const;
  const review = await controls(request);
  expect.assert(review.kind === "review");
  expect(await search()).toEqual(page);
  expect(await controls({ kind: "apply", token: review.token })).toEqual({ kind: "stale" });
  const next = await controls(request);
  expect.assert(next.kind === "review");
  const apply = { kind: "apply", token: next.token } as const;
  expect(await controls(apply, [{ ...owner, ownership: 1 }, other])).toEqual({ kind: "stale" });
  const second = { accountId: crypto.randomUUID(), grant: crypto.randomUUID() };
  expect(await update.searchAllowances(second, sites, apply, authorized)).toEqual({
    kind: "stale",
  });
  const concurrent = await update.searchAllowances(second, sites, request, authorized);
  expect.assert(concurrent.kind === "review");
  expect(await controls(apply)).toEqual({ kind: "applied", revision: 1 });
  expect(
    await update.searchAllowances(
      second,
      sites,
      { kind: "apply", token: concurrent.token },
      authorized,
    ),
  ).toEqual({ kind: "stale" });
  expect(await search()).toBeNull();
  await setLimits({ kind: "undo" });
  expect(await controls(apply)).toEqual({ kind: "applied", revision: 1 });
  expect(await controls({ kind: "read" })).toMatchObject({
    revision: 2,
    history: [{ edit: { kind: "undo" } }, { reason: "Sale", accountId: admin.accountId }],
    installation: { used: 1, refused: 1 },
  });
  expect(await search()).toEqual(page);
});

it("invalidates an outstanding review when the host pauses a transfer or the UTC month ends", async () => {
  await register(owner);
  const review = async () => {
    const result = await controls({
      kind: "review",
      revision: 0,
      reason: "Limit requests",
      edit: { kind: "defaults", site: 1, organization: 1, installation: 2 },
    });
    expect.assert(result.kind === "review");
    return () => controls({ kind: "apply", token: result.token });
  };
  const apply = await review();
  await update.updateUsageOwner(owner, move);
  expect(await apply()).toEqual({ kind: "stale" });
  await update.updateUsageOwner(owner, { kind: "finish", version: move.version });
  const february = Date.UTC(2040, 1, 1);
  vi.mocked(Date.now).mockReturnValue(february - 1);
  const next = await review();
  vi.mocked(Date.now).mockReturnValue(february);
  expect(await next()).toEqual({ kind: "stale" });
  expect(await controls({ kind: "read" })).toMatchObject({ revision: 0, history: [] });
});

it("refuses a restored inventory that would show capacity in a site's former organization", async () => {
  bind(async () => page);
  const moved = { ...owner, organizationId: move.organizationId, ownership: move.ownership };
  const sibling = { ...other, organizationId: move.organizationId };
  await register(moved);
  await register(sibling);
  expect(await service(sibling.projectId).search(query, midnight + 2000)).toEqual(page);

  const request = {
    kind: "review",
    revision: 0,
    reason: "Share a single request",
    edit: { kind: "defaults", site: null, organization: 1, installation: null },
  } as const;
  expect(await controls(request, [owner, sibling])).toEqual({ kind: "stale" });
  expect(await controls(request, [moved, sibling])).toMatchObject({
    kind: "review",
    sites: [
      { projectId: moved.projectId, remaining: 0 },
      { projectId: sibling.projectId, remaining: 0 },
    ],
  });
});

it("rechecks every active project after authorization without losing a committed receipt", async () => {
  await register(owner);
  const review = async (revision: number, site: number) => {
    const result = await controls({
      kind: "review",
      revision,
      reason: "Trial",
      edit: { kind: "defaults", site, organization: null, installation: null },
    });
    expect.assert(result.kind === "review");
    return { kind: "apply", token: result.token } as const;
  };
  const first = await review(0, 1);
  expect(await controls(first)).toEqual({ kind: "applied", revision: 1 });
  const pause = await review(1, 0);
  const added = { ...owner, projectId: crypto.randomUUID() };
  const result = await update.searchAllowances(admin, sites, pause, async () => {
    await register(added);
    return true;
  });
  expect(result).toEqual({ kind: "stale" });
  expect(await controls(first)).toEqual({ kind: "applied", revision: 1 });
  expect(await controls({ kind: "read" }, [...sites, added])).toMatchObject({
    revision: 1,
    policy: { site: 1 },
  });
});

it("gives a site its effective allowance without the host's totals, including an expiring exception", async () => {
  bind(async () => page);
  await register(owner);
  await register(other);
  await setLimits({ kind: "defaults", installation: 5, organization: 6, site: 2 });
  await setLimits({
    kind: "exception",
    projectId: owner.projectId,
    limit: null,
    expires: midnight + 1,
  });
  for (let i = 0; i < 4; i++) await search();
  const read = async () => (await update.readSiteUsage([owner], 1))[0]?.search;
  const until = Date.UTC(2040, 1, 1);
  expect(await read()).toEqual({
    remaining: 1,
    limit: null,
    until,
    exception: { expires: midnight + 1, inherited: 2 },
    limiting: ["installation"],
    warnings: { installation: "near", organization: null, site: null },
  });
  expect(await update.searchWarnings()).toMatchObject({ installation: "near", until });
  await search();
  vi.mocked(Date.now).mockReturnValue(midnight + 1);
  expect(await read()).toEqual({
    remaining: 0,
    limit: 2,
    until,
    exception: null,
    limiting: ["site", "installation"],
    warnings: { installation: "spent", organization: "near", site: "spent" },
  });
  await update.updateUsageOwner(owner, move);
  expect(await read()).toBeUndefined();
  const warnings = await update.searchWarnings();
  expect(warnings.sites.map(({ owner }) => owner.projectId)).toEqual([other.projectId]);
  vi.mocked(Date.now).mockReturnValue(until);
  expect(await update.searchWarnings()).toEqual({
    until: Date.UTC(2040, 2, 1),
    installation: null,
    sites: [],
  });
});

it("splits a delayed reporting batch at the transfer and ignores later work after retirement", async () => {
  const reports = exports.HostedReporting({ props: { projectId: owner.projectId } });
  await register(owner);
  const next = {
    ...owner,
    organizationId: move.organizationId,
    ownership: move.ownership,
    since: new Date(midnight + 10),
  };
  await update.updateUsageOwner(owner, move);
  await update.updateUsageOwner(next, { kind: "finish", version: move.version });
  vi.mocked(Date.now).mockReturnValue(midnight + 20);
  await reports.record([
    { kind: "accepted", at: midnight + 9, bytes: 55 },
    { kind: "accepted", at: midnight + 10, bytes: 89 },
    { kind: "query", at: midnight + 11 },
    { kind: "query", at: midnight + 12 },
  ]);
  expect(await update.readSiteUsage([owner], 1)).toEqual([]);
  const [site] = await update.readSiteUsage([next], 1);
  expect(site?.report.meters).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        meter: "analytics.ingested",
        today: expect.objectContaining({ total: 89 }),
      }),
      expect.objectContaining({
        meter: "analytics.queries",
        today: expect.objectContaining({ total: 2 }),
      }),
    ]),
  );
  await update.updateUsageOwner(next, { kind: "retire" });
  await reports.record([{ kind: "accepted", at: midnight + 8, bytes: 100 }]);
  const earlier = await runInDurableObject(installation(), (_, state) =>
    Effect.runPromise(
      Effect.provide(
        readUsage("analytics.ingested", [
          {
            scope: { ...owner, installation: "try", previewId: null },
            producer: "reporting",
            since: midnight,
            until: midnight + 10,
          },
        ]),
        Database.layer(state.storage),
      ),
    ),
  );
  expect(earlier).toMatchObject({ total: 55, coverage: "partial" });
});
