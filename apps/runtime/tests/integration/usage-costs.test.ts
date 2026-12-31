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
  refreshFailed,
  usageModule,
} from "@repo/module/usage";
import { runInDurableObject } from "cloudflare:test";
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

const january = Date.UTC(2026, 0, 1);
const february = Date.UTC(2026, 1, 1);
const transfer = february - day;
const otherSites = Array.from({ length: 12 }, (_, i) => `shop-${i}`);
const newOwner = sitePeriod("clay", transfer, february, 2);
const month = [
  sitePeriod("clay", january, transfer),
  ...otherSites.map((id) => sitePeriod(id, january, february)),
  newOwner,
];

it("prices 13 sites over 31 days and allocates the account charge once across a transfer", async () => {
  await host(migrate([usageModule], null));
  const days = Array.from({ length: 31 }, (_, i) => january + i * day);
  await runInDurableObject(installation(), (_, { storage }) => {
    storage.sql.exec(
      `INSERT INTO pakshi_usage (installation, project, organization, ownership, preview,
        producer, meter, since, until, version, observed_at, partial, quantity)
      SELECT 'public', project.value, 'studio-0', 0, '', 'reporting', 'analytics.scanned',
        date.value, date.value + ?, 1, date.value + ?, 0, ?
      FROM json_each(?) project CROSS JOIN json_each(?) date
      WHERE project.value != 'clay' OR date.value < ?`,
      day,
      day,
      gb,
      JSON.stringify(["clay", ...otherSites]),
      JSON.stringify(days),
      transfer,
    );
  });
  const meter = "analytics.scanned";
  const rate = { meter, unit: "bytes", currency: "USD" } as const;
  await host(
    recordPrice({ ...rate, version: "a", effectiveAt: january, perUnit: "0.00000000001" }),
  );
  await host(
    recordPrice({ ...rate, version: "b", effectiveAt: transfer, perUnit: "0.00000000002" }),
  );
  const billing = { since: january, until: february, observedAt: february };
  await host(recordProvider({ ...scanned, ...billing, quantity: 500 * gb }));
  await host(recordProvider({ ...bill, ...billing, amount: "0.99" }));
  const shares = () => host(allocateCharge({ ...charge, ...billing }, meter, month, february + 1));
  const estimate = () => host(estimateUsage(meter, month, "USD"));
  expect(await host(readUsage(meter, month))).toMatchObject({
    coverage: "partial",
    total: 402 * gb,
  });
  expect((await estimate()).estimate).toBeNull();
  expect(await shares()).toBeNull();

  await host(
    recordUsage(newOwner, {
      meter,
      unit: "bytes",
      version: 1,
      observedAt: february,
      coverage: "complete",
      total: gb,
    }),
  );
  expect(await estimate()).toMatchObject({
    usage: { coverage: "complete", total: 403 * gb, observedAt: january + day },
    estimate: { amount: "4.16" },
  });
  const allocation = await shares();
  expect(allocation?.shares).toHaveLength(13);
  expect(allocation).toMatchObject({
    shares: expect.arrayContaining([
      expect.objectContaining({ projectId: "clay", quantity: 31 * gb, amount: "0.06" }),
    ]),
    unassigned: "0.21",
  });

  await host(refreshFailed(newOwner, meter, february + 1));
  expect((await estimate()).estimate).toMatchObject({ amount: "4.16", coverage: "stale" });
  expect(await shares()).toBeNull();
});

it("rejects an overlapping owner even when other sites separate the two assignments", async () => {
  await host(migrate([usageModule], null));
  const overlap = sitePeriod("clay", transfer - day, transfer, 3);
  await expect(host(readUsage("analytics.scanned", [...month, overlap]))).rejects.toMatchObject({
    _tag: "UsageRangeInvalid",
    reason: "overlap",
  });
});

it("allows a split day for each of 75 sites in a month and rejects larger reports", async () => {
  await host(migrate([usageModule], null));
  const noon = january + day / 2;
  const periods = Array.from({ length: 75 }, (_, i) => `shop-${i}`).flatMap((id) => [
    sitePeriod(id, january, noon),
    sitePeriod(id, noon, february, 2),
  ]);
  expect(await host(readUsage("analytics.scanned", periods))).toMatchObject({
    coverage: "unavailable",
  });
  periods.push(sitePeriod("extra", january, january + day));
  await expect(host(readUsage("analytics.scanned", periods))).rejects.toMatchObject({
    _tag: "UsageRangeInvalid",
    reason: "tooManyDays",
  });
});

it("keeps the 400 day limit for one site across owners", async () => {
  await host(migrate([usageModule], null));
  const periods = [
    sitePeriod("clay", january, february),
    sitePeriod("clay", february, february + 370 * day, 2),
  ];
  await expect(host(readUsage("analytics.scanned", periods))).rejects.toMatchObject({
    _tag: "UsageRangeInvalid",
    reason: "tooManyDays",
  });
});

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
