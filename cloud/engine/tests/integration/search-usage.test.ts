import type { UsageOwner } from "@repo/cloud-projects";
import { day, minute } from "@repo/definition/time";
import { Database } from "@repo/module/runtime";
import { recordPrice, recordUsage } from "@repo/module/usage";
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
const report = (who: UsageOwner, until = midnight + day) =>
  installation().searchUsage(who, midnight, until);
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
  expect(await installation().searchUsage(owner, tomorrow, tomorrow + 1)).toMatchObject({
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
