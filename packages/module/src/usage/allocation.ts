import { decimalsOf } from "@repo/definition/numbers";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";

import { transaction } from "../database/database.ts";
import { measurements, type Meter } from "./catalog.ts";
import type { UsagePeriod } from "./period.ts";
import { readProvider, type ProviderCharge } from "./provider.ts";
import { seriesOf, usageRows } from "./read.ts";

type AccountPeriod = UsagePeriod & Pick<ProviderCharge, "account" | "source">;

/**
 * Operator only. Supply the trusted account mapping at the time of use, including every
 * ownership interval for a site. The account charge already reflects shared allowances.
 */
export const allocateCharge = Effect.fn("allocateCharge")(function* (
  key: ProviderCharge,
  meter: Meter,
  periods: readonly AccountPeriod[],
  asOf: number,
  freshSince: number = 0,
) {
  const definition = measurements[meter];
  if (
    !("provider" in definition) ||
    definition.provider !== key.metric ||
    definition.unit !== key.unit ||
    periods.some((p) => p.account !== key.account || p.source !== key.source)
  )
    return null;

  const cost = yield* readProvider(key, asOf, freshSince);
  const account = yield* readProvider({ ...key, kind: "usage" }, asOf, freshSince);
  if (
    cost.kind !== "charge" ||
    cost.coverage !== "complete" ||
    cost.amount === null ||
    account.kind !== "usage" ||
    account.coverage !== "complete" ||
    typeof account.quantity !== "number" ||
    !account.quantity
  )
    return null;

  const charge = BigDecimal.fromStringUnsafe(cost.amount);
  if (BigDecimal.isNegative(charge)) return null;

  const { usage, rows } = yield* usageRows(meter, periods, freshSince);
  if (
    usage.coverage !== "complete" ||
    usage.aggregation !== "total" ||
    usage.total === null ||
    usage.total > account.quantity
  )
    return null;

  const digits = decimalsOf(key.currency);
  const total = BigDecimal.scale(charge, Math.max(digits, charge.scale));
  let remaining = charge;
  const shares = [];
  for (const site of Object.values(Array.groupBy(rows, seriesOf))) {
    let until = key.since;
    let quantity = 0;
    for (const row of site) {
      if (row.since !== until || row.observed_at > asOf) return null;
      until = row.until;
      quantity += row.quantity;
    }
    if (until !== key.until) return null;

    const { installation, project, preview } = site[0];
    const part = (total.value * BigInt(quantity)) / BigInt(account.quantity);
    const amount = BigDecimal.scale(BigDecimal.make(part, total.scale), digits);
    remaining = BigDecimal.subtract(remaining, amount);
    shares.push({
      installation,
      projectId: project,
      previewId: preview || null,
      quantity,
      amount: BigDecimal.format(amount),
    });
  }
  return { currency: key.currency, shares, unassigned: BigDecimal.format(remaining) };
}, transaction);
