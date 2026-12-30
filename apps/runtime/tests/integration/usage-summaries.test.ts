import { siteObjectName } from "@repo/definition/hosting";
import { migrate } from "@repo/module/host";
import { Database } from "@repo/module/runtime";
import {
  estimateUsage,
  recordPrice,
  hostedUsage,
  readUsage,
  recordUsage,
  refreshFailed,
  usageModule,
  type UsagePeriod,
} from "@repo/module/usage";
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { rows } from "../support/database.ts";
import { openSite, siteOf } from "../support/studio.ts";
import { backupInfo } from "./deployer.ts";

const site = () => env.OBJECT.getByName(siteObjectName);
const installation = () => env.OBJECT.getByName("installation");
const restart = (object: ReturnType<typeof site>) =>
  expect(runInDurableObject(object, (_, state) => state.abort("Restart"))).rejects.toThrow(
    "Restart",
  );
const run = <A, E>(work: Effect.Effect<A, E, Database>, object = site()) =>
  runInDurableObject(object, (_, { storage }) =>
    Effect.runPromise(Effect.provide(work, Database.layer(storage))),
  );

const midnight = Date.UTC(2026, 11, 26);
const day = 86_400_000;
const noon = midnight + day / 2;
const tomorrow = midnight + day;
const first = { scope: "local", producer: "search", since: midnight, until: tomorrow } as const;
const second = { ...first, since: tomorrow, until: tomorrow + day };
const both = { ...first, until: second.until };
const search = (total: number, version = 1, observedAt = tomorrow) =>
  ({
    meter: "search.remote",
    unit: "requests",
    coverage: "complete",
    total,
    version,
    observedAt,
  }) as const;

it("keeps the corrected cumulative total and refuses an older or conflicting version after a restart", async () => {
  await openSite(siteOf({}));
  const record = (total: number, version: number) =>
    run(recordUsage(first, search(total, version)));
  expect(await record(7, 1)).toBe("saved");
  expect(await record(5, 2)).toBe("saved");
  await restart(site());
  expect(await record(7, 1)).toBe("older");
  expect(await record(5, 2)).toBe("replay");
  expect(await record(8, 2)).toBe("conflict");
  expect(await run(recordUsage(first, { ...search(5, 2), coverage: "partial" }))).toBe("conflict");
  expect(await run(readUsage("search.remote", [first]))).toMatchObject({
    total: 5,
    sourceVersion: 2,
    coverage: "complete",
    stale: false,
    observedAt: tomorrow,
  });
});

it("counts a growing day once and refuses measurements from the wrong source", async () => {
  await openSite(siteOf({}));
  expect(await run(recordUsage({ ...first, producer: "delivery" }, search(9)))).toBe("invalid");
  expect(await run(recordUsage(both, search(9, 1, both.until)))).toBe("invalid");
  expect(await run(recordUsage(first, search(-1)))).toBe("invalid");
  await run(recordUsage({ ...first, until: noon }, search(4, 1, noon)));
  expect(await run(readUsage("search.remote", [first]))).toMatchObject({
    total: 4,
    coverage: "partial",
  });
  await run(recordUsage(first, search(6, 2)));
  expect(await run(readUsage("search.remote", [first]))).toMatchObject({
    total: 6,
    coverage: "complete",
  });
  await expect(run(readUsage("search.remote", [first, both]))).rejects.toMatchObject({
    _tag: "UsageRangeInvalid",
    reason: "overlap",
  });
});

it("only accepts registered measurements in their declared units", async () => {
  await openSite(siteOf({}));
  // @ts-expect-error Site analytics names cannot declare infrastructure measurements.
  expect(await run(recordUsage(first, { ...search(1), meter: "shop.opened" }))).toBe("invalid");
  const events = { ...first, producer: "reporting" } as const;
  const mixed = { ...search(1), meter: "analytics.events", unit: "bytes" } as const;
  // @ts-expect-error The reporting service counts events separately from scanned bytes.
  expect(await run(recordUsage(events, mixed))).toBe("invalid");
  const audio = { ...first, producer: "transcription" } as const;
  await run(recordUsage(audio, { ...search(90), meter: "audio.submitted", unit: "seconds" }));
  expect(await run(readUsage("audio.submitted", [audio]))).toMatchObject({
    feature: "transcription",
    label: "Audio submitted",
    unit: "seconds",
    total: 90,
  });
});

it("keeps a measured zero after a failed refresh and never fills a missing day with it", async () => {
  await openSite(siteOf({}));
  await run(recordUsage(first, search(0)));
  expect(await run(readUsage("search.remote", [second]))).toMatchObject({
    total: null,
    coverage: "unavailable",
    observedAt: null,
  });
  expect(await run(readUsage("search.remote", [both]))).toMatchObject({
    total: 0,
    coverage: "partial",
  });
  await run(refreshFailed(first, "search.remote", tomorrow + 10));
  await run(recordUsage(first, search(0)));
  expect(await run(readUsage("search.remote", [first]))).toMatchObject({
    total: 0,
    coverage: "stale",
    observedAt: tomorrow,
    stale: true,
  });
  await run(recordUsage(second, { ...search(3, 1, second.until), coverage: "partial" }));
  await run(recordUsage(first, search(2, 2, second.until)));
  expect(await run(readUsage("search.remote", [both]))).toMatchObject({
    total: 5,
    stale: false,
    coverage: "partial",
  });
  await run(recordUsage(second, search(4, 2, second.until)));
  expect(await run(readUsage("search.remote", [both], second.until + 1))).toMatchObject({
    total: 6,
    stale: true,
  });
});

it("reports the latest inventory and highest peak, integrating only covered time", async () => {
  await openSite(siteOf({}));
  const inventory = { ...first, producer: "inventory" } as const;
  const report = () => run(readUsage("files.stored", [{ ...inventory, until: second.until }]));
  const sample = {
    meter: "files.stored",
    unit: "bytes",
    version: 1,
    observedAt: tomorrow,
    coverage: "complete",
    current: 30,
    peak: 50,
    byteMilliseconds: 3_456_000_000n,
  } as const;
  await run(recordUsage(inventory, sample));
  expect(await report()).toMatchObject({ coverage: "partial", byteMilliseconds: null });
  const later = { ...second, producer: "inventory" } as const;
  const reading = { ...sample, observedAt: second.until, current: 10, peak: 20 };
  await run(recordUsage(later, { ...reading, byteMilliseconds: null }));
  expect(await report()).toMatchObject({ current: 10, peak: 50, byteMilliseconds: null });
  await run(recordUsage(later, { ...reading, version: 2, byteMilliseconds: 1_296_000_000n }));
  expect(await report()).toMatchObject({
    current: 10,
    peak: 50,
    byteMilliseconds: 4_752_000_000n,
    coverage: "complete",
  });
});

it("leaves a restore gap until a fresh local reading supersedes the last accepted version", async () => {
  await openSite(siteOf({}));
  await run(recordUsage(first, search(8, 4)));
  const { rules } = await backupInfo();
  for (const table of rules.without) await rows(`DELETE FROM "${table}"`);
  await rows("INSERT INTO pakshi_restores VALUES ('rewind', ?, ?)", midnight, tomorrow + 1);
  for (const statement of rules.afterwards) await rows(statement);
  expect(await run(readUsage("search.remote", [first]))).toMatchObject({
    total: null,
    coverage: "unavailable",
    gap: "rewind",
  });
  const checkpoint = { restoreId: "rewind", lastVersion: 4 };
  expect(await run(recordUsage(first, search(8, 4)))).toBe("needsRefresh");
  expect(await run(recordUsage(first, search(2, 3, tomorrow + 2), checkpoint))).toBe(
    "needsRefresh",
  );
  expect(
    await run(
      recordUsage(first, search(6, 5, tomorrow + 3), { ...checkpoint, restoreId: "earlier" }),
    ),
  ).toBe("needsRefresh");
  expect(await run(recordUsage(first, search(6, 5, tomorrow + 3), checkpoint))).toBe("saved");
  expect(await run(readUsage("search.remote", [first]))).toMatchObject({ total: 6, gap: null });
});

it("keeps late usage with its original owner and keeps retired previews apart from live work", async () => {
  const host = <A, E>(work: Effect.Effect<A, E, Database>) => run(work, installation());
  await host(migrate([usageModule], null));
  const scope = {
    installation: "public",
    previewId: null,
    projectId: "clay",
    producer: "search",
  } as const;
  const initial = {
    ...scope,
    organizationId: "garden",
    ownership: 0,
    since: midnight,
    until: noon,
  };
  const next = { ...scope, organizationId: "nursery", ownership: 2, since: noon, until: tomorrow };
  const retired = { ...initial, since: new Date(midnight), until: new Date(noon) };
  const a = hostedUsage(initial, retired);
  const b = hostedUsage(next, { ...next, since: new Date(noon), until: null });
  const preview = hostedUsage({ ...initial, previewId: "retired" }, retired);
  const report = (...periods: UsagePeriod[]) => host(readUsage("search.remote", periods));
  await host(recordUsage(b, search(3)));
  await host(recordUsage(preview, search(12)));
  expect(await report(a, b)).toMatchObject({ total: 3, coverage: "partial" });
  const unverified = hostedUsage({ ...initial, until: noon + 1 }, retired);
  expect(await host(recordUsage(unverified, search(20)))).toBe("unassigned");
  expect(await report(unverified, b)).toMatchObject({ total: 3, coverage: "partial" });
  await host(recordUsage(a, search(7)));
  expect(await report(a, b)).toMatchObject({ total: 10, coverage: "complete" });
  await host(recordUsage(a, search(5, 2)));
  await restart(installation());
  expect(await report(b)).toMatchObject({ total: 3 });
  expect(await report(a)).toMatchObject({ total: 5, sourceVersion: 2 });
  expect(await report(a, b)).toMatchObject({ total: 8 });
  expect(await report(preview)).toMatchObject({ total: 12 });
  const other = hostedUsage({ ...initial, installation: "other" }, retired);
  expect(await report(other)).toMatchObject({ total: null, coverage: "unavailable" });
});

const price = {
  meter: "search.remote",
  unit: "requests",
  currency: "USD",
  effectiveAt: midnight,
  version: "winter",
  perUnit: "0.00075",
} as const;

it("prices each day's corrected usage at the rate in effect that day", async () => {
  await openSite(siteOf({}));
  await run(recordUsage(first, search(3)));
  await run(recordUsage(second, search(7, 1, second.until)));
  expect(await run(recordPrice(price))).toBe("saved");
  const later = { ...price, effectiveAt: tomorrow, version: "spring", perUnit: "0.001" };
  expect(await run(recordPrice(later))).toBe("saved");
  await restart(site());
  expect(await run(recordPrice(price))).toBe("replay");
  expect(await run(recordPrice({ ...price, perUnit: "0.99" }))).toBe("conflict");
  expect(await run(recordPrice({ ...later, version: "other" }))).toBe("conflict");
  await run(recordUsage(second, search(2, 2, second.until + 1)));
  expect(await run(estimateUsage("search.remote", [both], "USD"))).toMatchObject({
    usage: { total: 5, coverage: "complete" },
    estimate: {
      kind: "listPriceBeforeAllowances",
      amount: "0.00425",
      currency: "USD",
      unit: "requests",
      lines: [
        { effectiveAt: midnight, version: "winter", perUnit: "0.00075", quantity: 3n },
        { effectiveAt: tomorrow, version: "spring", perUnit: "0.001", quantity: 2n },
      ],
    },
  });
});

it("keeps unknown usage and unpriced quantities distinct from zero", async () => {
  await openSite(siteOf({}));
  const estimate = () => run(estimateUsage("search.remote", [first], "USD"));
  await run(recordPrice(price));
  expect(await estimate()).toMatchObject({ usage: { coverage: "unavailable" }, estimate: null });
  await run(recordUsage(first, search(0)));
  expect(await estimate()).toMatchObject({ estimate: { amount: "0" } });
  await run(recordUsage(first, search(5, 2)));
  expect(await run(estimateUsage("search.remote", [first], "AUD"))).toMatchObject({
    usage: { total: 5 },
    estimate: null,
  });
  await run(refreshFailed(first, "search.remote", tomorrow + 5));
  expect(await estimate()).toMatchObject({
    usage: { observedAt: tomorrow },
    estimate: { coverage: "stale", amount: "0.00375" },
  });
  await run(recordPrice({ ...price, version: "midday", effectiveAt: noon, perUnit: "0.01" }));
  expect(await estimate()).toMatchObject({ usage: { total: 5 }, estimate: null });
});

it("prices only the covered storage integral, even beyond safe integer precision", async () => {
  await openSite(siteOf({}));
  const inventory = { ...first, producer: "inventory" } as const;
  const sample = {
    meter: "files.stored",
    unit: "bytes",
    current: 100_000_000,
    peak: 200_000_000,
    version: 1,
    observedAt: tomorrow,
    coverage: "complete",
    byteMilliseconds: null,
  } as const;
  const estimate = () => run(estimateUsage("files.stored", [inventory], "USD"));
  await run(
    recordPrice({
      ...price,
      meter: "files.stored",
      unit: "byteMilliseconds",
      perUnit: "0.000000000000001",
    }),
  );
  await run(recordUsage(inventory, sample));
  expect((await estimate()).estimate).toBeNull();
  await run(
    recordUsage(inventory, { ...sample, version: 2, byteMilliseconds: 9_007_199_254_740_993n }),
  );
  expect((await estimate()).estimate).toMatchObject({ amount: "9.007199254740993" });
});
