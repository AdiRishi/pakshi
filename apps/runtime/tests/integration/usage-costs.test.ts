import { migrate } from "@repo/module/host";
import {
  readProvider,
  readUsage,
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
