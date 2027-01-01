import type { UsageOwner } from "@repo/cloud-projects";
import { day, minute } from "@repo/definition/time";
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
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
