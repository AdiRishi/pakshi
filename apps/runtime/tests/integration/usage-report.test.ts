import {
  readLocalUsageReport,
  recordRequest,
  recordPrice,
  recordProvider,
  recordUsage,
  refreshFailed,
} from "@repo/module/usage";
import { expect, it } from "vitest";

import { inDatabase, measureDatabaseWork, rows } from "../support/database.ts";
import { openSite, siteOf } from "../support/studio.ts";
import { run } from "../support/usage.ts";

const day = 86_400_000;
const today = Date.UTC(2027, 0, 1);
const yesterday = today - day;
const earlier = yesterday - day;
const report = (now = today, days = 1) =>
  run(readLocalUsageReport({ now, days, currency: "USD", freshSince: now - 60_000 }));

const audio = (since: number, total: number, version = 1) =>
  run(
    recordUsage(
      { scope: "local", since, until: since + day, producer: "transcription" },
      {
        meter: "audio.submitted",
        unit: "seconds",
        version,
        coverage: "complete",
        observedAt: since + day,
        total,
      },
    ),
  );

it("compares completed UTC days across New Year and keeps the midnight search in today", async () => {
  await openSite(siteOf({}));
  await audio(earlier, 0);
  await audio(yesterday, 90);
  await audio(yesterday, 120, 2);
  await inDatabase((sql) => recordRequest("search.remote", sql, today));
  const result = await report();
  expect(result.today).toMatchObject({ since: today, until: today + 1, subtotal: null });
  expect(result.latestCompleted).toMatchObject({ since: yesterday, until: today });
  expect(result.previousCompleted).toMatchObject({ since: earlier, until: yesterday });
  expect(result.meters.find(({ meter }) => meter === "audio.submitted")).toMatchObject({
    feature: "transcription",
    unit: "seconds",
    today: { total: null, coverage: "unavailable", observedAt: null },
    latestCompleted: { total: 120, coverage: "complete", estimate: null },
    previousCompleted: { total: 0, coverage: "complete" },
    change: { total: 120, amount: null },
  });
  expect(result.meters.find(({ meter }) => meter === "search.remote")).toMatchObject({
    today: { total: 1, coverage: "partial", observedAt: today + 1, estimate: null },
    latestCompleted: { total: null, coverage: "unavailable" },
    change: null,
  });
});

it("shows the restore gap until the worker catches up and retains later partial search starts", async () => {
  await openSite(siteOf({}));
  const restored = today + 1000;
  await rows("INSERT INTO pakshi_restores VALUES ('rewind', ?, ?)", yesterday, restored);
  const search = async (now: number) => {
    const result = await report(now);
    expect(result.restoredAt).toBe(restored);
    return result.meters.find(({ meter }) => meter === "search.remote");
  };
  await inDatabase((sql) => recordRequest("search.remote", sql, today));
  expect((await search(today))?.today).toMatchObject({
    total: null,
    gap: "rewind",
    coverage: "unavailable",
  });
  await inDatabase((sql) => recordRequest("search.remote", sql, restored));
  expect((await search(restored))?.today).toMatchObject({
    total: 1,
    gap: "rewind",
    coverage: "partial",
    stale: false,
  });
  expect((await search(restored + 120_000))?.today).toMatchObject({
    total: 1,
    observedAt: restored + 1,
    gap: "rewind",
    coverage: "partial",
    stale: true,
  });
  const tomorrow = today + day;
  await inDatabase((sql) => recordRequest("search.remote", sql, tomorrow));
  expect(await search(tomorrow)).toMatchObject({
    today: { total: 1, gap: null },
    latestCompleted: { total: 1, coverage: "partial", gap: "rewind", stale: false },
    previousCompleted: { total: null, coverage: "unavailable", gap: "rewind" },
    change: null,
  });
});

const price = {
  meter: "audio.submitted",
  unit: "seconds",
  version: "trial",
  currency: "USD",
  effectiveAt: earlier - 2 * day,
  perUnit: "0.1",
} as const;

it("leaves a missing day unpriced and withholds comparisons after a failed refresh", async () => {
  await openSite(siteOf({}));
  await run(recordPrice(price));
  await audio(earlier - 2 * day, 1);
  await audio(earlier - day, 1);
  await audio(yesterday, 0);
  const result = await report(today, 2);
  expect(result.latestCompleted.subtotal).toBeNull();
  expect(result.meters.find(({ meter }) => meter === "audio.submitted")).toMatchObject({
    previousCompleted: { total: 2, coverage: "complete", estimate: { amount: "0.2" } },
    latestCompleted: { total: 0, coverage: "partial", estimate: null },
    change: null,
  });
  await audio(earlier, 0);
  const filled = await report(today, 2);
  expect(filled.latestCompleted.subtotal).toMatchObject({
    amount: "0",
    partial: true,
    stale: false,
  });
  expect(filled.meters.find(({ meter }) => meter === "audio.submitted")?.change).toEqual({
    total: -2,
    amount: "-0.2",
  });
  await run(
    refreshFailed(
      { scope: "local", since: yesterday, until: today, producer: "transcription" },
      "audio.submitted",
      today + 1,
    ),
  );
  const stale = await report(today + 2, 2);
  expect(stale.latestCompleted.subtotal).toMatchObject({ amount: "0", stale: true });
  expect(stale.meters.find(({ meter }) => meter === "audio.submitted")).toMatchObject({
    latestCompleted: { total: 0, coverage: "stale", estimate: { amount: "0" } },
    change: null,
  });
});

it("keeps byte-milliseconds and the known list-price subtotal exact in JSON", async () => {
  await openSite(siteOf({}));
  await run(recordPrice(price));
  await audio(yesterday, 1);
  await run(
    recordPrice({
      ...price,
      meter: "files.stored",
      unit: "byteMilliseconds",
      perUnit: "0.000000000000001",
    }),
  );
  const sample = (since: number, current: number, peak: number, byteMilliseconds: bigint) =>
    run(
      recordUsage(
        { scope: "local", producer: "inventory", since, until: since + day },
        {
          meter: "files.stored",
          unit: "bytes",
          coverage: "complete",
          version: 1,
          observedAt: since + day,
          current,
          peak,
          byteMilliseconds,
        },
      ),
    );
  await sample(earlier, 120_000_000, 150_000_000, 9_000_000_000_000_000n);
  await sample(yesterday, 100_000_000, 200_000_000, 9_007_199_254_740_993n);
  const result = await report();
  expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  expect(result.latestCompleted.subtotal).toEqual({
    kind: "listPriceBeforeAllowances",
    amount: "9.107199254740993",
    partial: true,
    stale: false,
  });
  expect(result.meters.find(({ meter }) => meter === "files.stored")).toMatchObject({
    latestCompleted: {
      current: 100_000_000,
      peak: 200_000_000,
      byteMilliseconds: "9007199254740993",
      estimate: { amount: "9.007199254740993", lines: [{ quantity: "9007199254740993" }] },
    },
    change: { current: -20_000_000, peak: 50_000_000, amount: "0.007199254740993" },
  });
});

it("isolates the local report from hosted usage and the operator's account bill", async () => {
  await openSite(siteOf({}));
  await run(
    recordUsage(
      {
        scope: {
          installation: "host",
          projectId: "clay",
          organizationId: "garden",
          ownership: 1,
          previewId: null,
        },
        producer: "reporting",
        since: yesterday,
        until: today,
      },
      {
        meter: "analytics.scanned",
        unit: "bytes",
        total: 100,
        observedAt: today,
        version: 1,
        coverage: "complete",
      },
    ),
  );
  await run(
    recordProvider({
      kind: "charge",
      metric: "basin.scanned",
      unit: "bytes",
      account: "operator-account",
      source: "synthetic",
      currency: "USD",
      amount: "123.45",
      status: "complete",
      since: yesterday,
      until: today,
      observedAt: today,
    }),
  );
  const result = await report();
  expect(result.meters.find(({ meter }) => meter === "analytics.scanned")).toMatchObject({
    latestCompleted: { total: null, coverage: "unavailable", estimate: null },
  });
  expect(result.latestCompleted.subtotal).toBeNull();
  expect(JSON.stringify(result)).not.toMatch(/operator-account|123\.45|basin\.scanned/);
});

it("reads and prices two 31-day windows without issuing a statement per day", async () => {
  await openSite(siteOf({}));
  await run(recordPrice({ ...price, effectiveAt: today - 62 * day }));
  for (let offset = 1; offset <= 62; offset++) await audio(today - offset * day, 1);
  const measure = (days: number, amount: string) =>
    measureDatabaseWork(async () => {
      const result = await report(today, days);
      expect(result.latestCompleted.subtotal?.amount).toBe(amount);
      expect(result.previousCompleted.subtotal?.amount).toBe(amount);
    });
  const one = await measure(1, "0.1");
  const month = await measure(31, "3.1");
  expect(one.statements).toBeGreaterThan(0);
  expect(month.statements).toBeLessThanOrEqual(one.statements);
});
