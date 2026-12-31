import { migrate } from "@repo/module/host";
import {
  allocateCharge,
  estimateUsage,
  hostedUsage,
  readProvider,
  readUsage,
  recordPrice,
  recordProvider,
  recordUsage,
  usageModule,
} from "@repo/module/usage";
import { expect, it } from "vitest";

import { rows } from "../support/database.ts";
import { openSite, siteOf } from "../support/studio.ts";
import { host, installation, restart, run } from "../support/usage.ts";
import { backupInfo } from "./deployer.ts";

const since = Date.UTC(2026, 11, 26);
const day = 86_400_000;
const until = since + day;
const observedAt = until + 10;
const interval = {
  account: "shared",
  source: "synthetic",
  metric: "basin.scanned",
  unit: "bytes",
  since,
  until,
};
const usage = { ...interval, kind: "usage" } as const;
const charge = { ...interval, kind: "charge", currency: "USD" } as const;
const bill = { ...charge, observedAt, status: "complete", amount: "0.10" } as const;
const gb = 1_000_000_000;
const scanned = { ...usage, observedAt, status: "complete", quantity: 50 * gb } as const;

it("replaces a provider interval once per correction and keeps the original evidence", async () => {
  await host(migrate([usageModule], null));
  await host(recordProvider(scanned));
  expect(await host(recordProvider(bill))).toBe("saved");
  expect(await host(recordProvider(bill))).toBe("replay");
  expect(await host(recordProvider({ ...bill, amount: "0.06" }))).toBe("conflict");
  await host(recordProvider({ ...bill, observedAt: observedAt + 5, amount: "0.08" }));
  await host(recordProvider({ ...bill, observedAt: observedAt + 3, amount: "0.09" }));
  await restart(installation());
  expect(await host(readProvider(charge, observedAt))).toMatchObject({
    amount: "0.10",
    observedAt,
  });
  expect(await host(readProvider(charge, observedAt + 10))).toMatchObject({
    amount: "0.08",
    coverage: "complete",
    observedAt: observedAt + 5,
    ageMs: 5,
  });
  expect(await host(readProvider(usage, observedAt + 10))).toMatchObject({
    quantity: 50 * gb,
    observedAt,
  });
});

it("keeps the successful amount and its age through incomplete refreshes", async () => {
  await host(migrate([usageModule], null));
  await host(recordProvider(bill));
  let at = observedAt;
  for (const status of ["partial", "empty", "denied", "unsupported", "failed"] as const) {
    at += 10;
    await host(recordProvider({ ...charge, observedAt: at, status }));
    expect(await host(readProvider(charge, at + 1))).toMatchObject({
      amount: "0.10",
      observedAt,
      coverage: "stale",
      ageMs: at + 1 - observedAt,
      lastAttempt: { status, observedAt: at },
    });
  }
  await host(recordProvider({ ...bill, observedAt: at + 2, amount: "0" }));
  expect(await host(readProvider(charge, at + 3))).toMatchObject({
    amount: "0",
    coverage: "complete",
    ageMs: 1,
  });
});

it("keeps usage available without cost access and isolates fixed fees and other accounts", async () => {
  await openSite(siteOf({}));
  const local = { scope: "local", producer: "reporting", since, until } as const;
  await run(
    recordUsage(local, {
      meter: "analytics.scanned",
      unit: "bytes",
      total: 12,
      version: 1,
      observedAt,
      coverage: "complete",
    }),
  );
  await run(recordProvider(scanned));
  await run(recordProvider({ ...bill, account: "other" }));
  await run(recordProvider({ ...bill, currency: "AUD" }));
  await run(recordProvider({ ...bill, source: "other" }));
  await run(recordProvider({ ...bill, kind: "fixedFee", amount: "25" }));
  await run(recordProvider({ ...charge, observedAt, status: "empty" }));
  await run(recordProvider({ ...charge, observedAt: observedAt + 1, status: "denied" }));
  const at = observedAt + 2;
  expect(await run(readProvider(charge, at))).toMatchObject({
    coverage: "unavailable",
    observedAt: null,
    ageMs: null,
    amount: null,
    lastAttempt: { status: "denied" },
  });
  expect(await run(readProvider({ ...charge, kind: "fixedFee" }, at))).toMatchObject({
    amount: "25",
  });
  expect(await run(readProvider(usage, at))).toMatchObject({ quantity: 50 * gb });
  expect(await run(readUsage("analytics.scanned", [local]))).toMatchObject({ total: 12 });
  const { rules } = await backupInfo();
  for (const table of rules.without) await rows(`DELETE FROM "${table}"`);
  expect(await run(readProvider(usage, at))).toMatchObject({
    coverage: "unavailable",
    quantity: null,
  });
});

it("refuses imprecise quantities, malformed money and provider windows over 31 days", async () => {
  await host(migrate([usageModule], null));
  expect(await host(recordProvider({ ...scanned, quantity: 0.1 }))).toBe("invalid");
  expect(await host(recordProvider({ ...bill, amount: "NaN" }))).toBe("invalid");
  const end = since + 31 * day;
  expect(await host(recordProvider({ ...bill, until: end, observedAt: end }))).toBe("saved");
  expect(await host(recordProvider({ ...bill, until: end + 1, observedAt: end + 1 }))).toBe(
    "invalid",
  );
});

function sitePeriod(projectId: string, start = since, end = until, ownership = 0) {
  const stamp = {
    installation: "public",
    projectId,
    previewId: null,
    organizationId: "studio-" + ownership,
    ownership,
    producer: "reporting",
    since: start,
    until: end,
  } as const;
  const period = hostedUsage(stamp, { ...stamp, since: new Date(start), until: new Date(end) });
  return { ...period, account: interval.account, source: interval.source };
}

const clay = sitePeriod("clay");
const glass = sitePeriod("glass");
const scan = (period: ReturnType<typeof sitePeriod>, total: number, version = 1) =>
  host(
    recordUsage(period, {
      meter: "analytics.scanned",
      unit: "bytes",
      version,
      observedAt,
      coverage: "complete",
      total,
    }),
  );
const allocate = (periods: ReturnType<typeof sitePeriod>[], at = observedAt) =>
  host(allocateCharge(charge, "analytics.scanned", periods, at));

it("explains only the sites' shares of a 50 GB account charge after its shared allowance", async () => {
  await host(migrate([usageModule], null));
  await host(recordProvider(scanned));
  await host(recordProvider(bill));
  await host(recordProvider({ ...bill, kind: "fixedFee", amount: "25" }));
  await scan(clay, 20 * gb);
  await scan(glass, 10 * gb);
  const allocation = await allocate([clay, glass]);
  expect(allocation).toMatchObject({
    currency: "USD",
    shares: expect.arrayContaining([
      expect.objectContaining({ projectId: "clay", quantity: 20 * gb, amount: "0.04" }),
      expect.objectContaining({ projectId: "glass", quantity: 10 * gb, amount: "0.02" }),
    ]),
    unassigned: "0.04",
  });
  await host(recordProvider({ ...bill, observedAt: observedAt + 1, amount: "0.05" }));
  expect(await allocate([clay, glass], observedAt + 1)).toMatchObject({ unassigned: "0.02" });
  await expect(allocate([clay, clay])).rejects.toMatchObject({
    _tag: "UsageRangeInvalid",
    reason: "overlap",
  });
});

it("leaves rounding with the account and counts a transferred site only once", async () => {
  await host(migrate([usageModule], null));
  await host(recordProvider({ ...scanned, quantity: 3 * gb }));
  await host(recordProvider(bill));
  const noon = since + day / 2;
  const morning = sitePeriod("clay", since, noon);
  const afternoon = sitePeriod("clay", noon, until, 2);
  await scan(morning, gb);
  await scan(afternoon, gb);
  await scan(glass, gb);
  expect(await allocate([morning])).toBeNull();
  expect(await allocate([morning, afternoon, glass])).toMatchObject({
    shares: expect.arrayContaining([
      expect.objectContaining({ projectId: "clay", quantity: 2 * gb, amount: "0.06" }),
      expect.objectContaining({ projectId: "glass", quantity: gb, amount: "0.03" }),
    ]),
    unassigned: "0.01",
  });
});

it("requires matching account, source, billing interval, metric and units before allocation", async () => {
  await host(migrate([usageModule], null));
  await scan(clay, 20 * gb);
  await host(recordProvider(bill));
  for (const mismatch of [
    { account: "other" },
    { source: "other" },
    { since: since - 1 },
    { metric: "events" },
    { unit: "GB" },
  ]) {
    await host(recordProvider({ ...scanned, ...mismatch }));
  }
  expect(await allocate([clay])).toBeNull();
  await host(recordProvider(scanned));
  expect(await allocate([{ ...clay, account: "other" }])).toBeNull();
  expect(await allocate([{ ...clay, source: "other" }])).toBeNull();
  for (const mismatch of [{ unit: "GB" }, { metric: "events" }, { since: since - 1 }]) {
    await host(recordProvider({ ...bill, ...mismatch }));
    expect(
      await host(
        allocateCharge({ ...charge, ...mismatch }, "analytics.scanned", [clay], observedAt),
      ),
    ).toBeNull();
  }
  expect(await host(allocateCharge(charge, "analytics.events", [clay], observedAt))).toBeNull();
});

it("withholds shares for missing, conflicting or stale quantities", async () => {
  await host(migrate([usageModule], null));
  await host(recordProvider(scanned));
  await host(recordProvider(bill));
  await scan(clay, 40 * gb);
  expect(await allocate([clay, glass])).toBeNull();
  await scan(glass, 20 * gb);
  expect(await allocate([clay, glass])).toBeNull();
  await scan(glass, 10 * gb, 2);
  expect(await allocate([clay, glass])).toMatchObject({ unassigned: "0" });
  await host(recordProvider({ ...usage, observedAt: observedAt + 1, status: "partial" }));
  expect(await allocate([clay, glass], observedAt + 1)).toBeNull();
  expect(await host(readProvider(usage, observedAt + 1))).toMatchObject({
    coverage: "stale",
    quantity: 50 * gb,
    observedAt,
  });
});

it("keeps a local estimate during a billing outage and leaves fractional cents unassigned", async () => {
  await openSite(siteOf({}));
  const local = {
    scope: "local",
    producer: "reporting",
    since,
    until,
    account: "shared",
    source: "synthetic",
  } as const;
  await run(
    recordUsage(local, {
      meter: "analytics.scanned",
      unit: "bytes",
      total: 40 * gb,
      version: 1,
      observedAt,
      coverage: "complete",
    }),
  );
  await run(
    recordPrice({
      meter: "analytics.scanned",
      unit: "bytes",
      currency: "USD",
      version: "standard",
      effectiveAt: since,
      perUnit: "0.000000000003",
    }),
  );
  await run(recordProvider(scanned));
  await run(recordProvider({ ...charge, observedAt, status: "empty" }));
  const explain = (at: number) => run(allocateCharge(charge, "analytics.scanned", [local], at));
  expect(await explain(observedAt)).toBeNull();
  const estimate = () => run(estimateUsage("analytics.scanned", [local], "USD"));
  expect((await estimate()).estimate).toMatchObject({ amount: "0.12" });
  await run(recordProvider({ ...bill, amount: "0.019", observedAt: observedAt + 1 }));
  expect(await explain(observedAt + 1)).toMatchObject({
    shares: [{ amount: "0.01" }],
    unassigned: "0.009",
  });
  expect((await estimate()).estimate).toMatchObject({ amount: "0.12" });
});
