import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Database, transaction } from "../database/database.ts";
import { rowsOf } from "../database/rows.ts";
import { measurements, type Catalog, type Meter } from "./catalog.ts";
import type { UsagePeriod } from "./period.ts";
import { usageRows } from "./read.ts";
import { currencyCode, decimal, nonnegative } from "./values.ts";

export type ListPrice = {
  [M in Meter]: {
    readonly meter: M;
    readonly unit: Catalog[M]["aggregation"] extends "gauge"
      ? "byteMilliseconds"
      : Catalog[M]["unit"];
    readonly currency: string;
    readonly version: string;
    readonly effectiveAt: number;
    /** Decimal currency per unit. Null ends the previous rate without assuming a replacement. */
    readonly perUnit: string | null;
  };
}[Meter];

function pricedUnit(meter: Meter): ListPrice["unit"] {
  const definition = measurements[meter];
  return definition.aggregation === "gauge" ? "byteMilliseconds" : definition.unit;
}

const rateFields = {
  version: Schema.String,
  effectiveAt: Schema.Int,
  perUnit: Schema.NullOr(Schema.String),
};
const rates = rowsOf(Schema.Struct(rateFields));
const intervalRates = rowsOf(Schema.Struct({ ...rateFields, until: Schema.Int }));

export const recordPrice = Effect.fn("recordPrice")(function* (price: ListPrice) {
  const { meter, unit, currency, version, effectiveAt, perUnit } = price;
  if (
    !Object.hasOwn(measurements, meter) ||
    unit !== pricedUnit(meter) ||
    !currencyCode(currency) ||
    !version ||
    !nonnegative(effectiveAt) ||
    (perUnit !== null && !decimal(perUnit))
  )
    return "invalid" as const;
  const { sql } = yield* Database;
  const [old] = yield* rates(sql`SELECT version, effectiveAt, perUnit FROM pakshi_usage_prices
    WHERE meter = ${meter} AND currency = ${currency} AND (version = ${version} OR effectiveAt = ${effectiveAt})`);
  if (old)
    return old.version === version && old.effectiveAt === effectiveAt && old.perUnit === perUnit
      ? ("replay" as const)
      : ("conflict" as const);
  yield* sql`INSERT INTO pakshi_usage_prices ${sql.insert({ meter, unit, currency, version, effectiveAt, perUnit })}`;
  return "saved" as const;
}, transaction);

/** Price only authorized summaries. Never divide a cumulative total across a rate change. */
export const estimateUsage = Effect.fn("estimateUsage")(function* (
  meter: Meter,
  periods: readonly UsagePeriod[],
  currency: string,
  freshSince: number = 0,
) {
  const readings = yield* usageRows(meter, periods, freshSince);
  return yield* estimateRows(readings, currency);
}, transaction);

export const estimateRows = Effect.fnUntraced(function* (
  { usage, rows }: Effect.Success<ReturnType<typeof usageRows>>,
  currency: string,
) {
  const { meter } = usage;
  const unknown = { usage, estimate: null };
  if (usage.coverage === "unavailable" || usage.coverage === "partial") return unknown;
  const { sql } = yield* Database;
  const ends = [...new Set(rows.map((row) => row.until))];
  const schedule =
    yield* intervalRates(sql`SELECT d.value AS until, p.version, p.effectiveAt, p.perUnit
    FROM json_each(${JSON.stringify(ends)}) d CROSS JOIN pakshi_usage_prices p
    WHERE p.meter = ${meter} AND p.currency = ${currency} AND p.unit = ${pricedUnit(meter)}
      AND p.effectiveAt = (SELECT effectiveAt FROM pakshi_usage_prices
        WHERE meter = ${meter} AND currency = ${currency} AND effectiveAt < d.value
        ORDER BY effectiveAt DESC LIMIT 1)`);
  const byEnd = new Map(schedule.map((rate) => [rate.until, rate]));
  const lines = [];
  const amounts = [];
  for (const row of rows) {
    const rate = byEnd.get(row.until);
    if (!rate || rate.perUnit === null || rate.effectiveAt > row.since) return unknown;
    const value = usage.aggregation === "total" ? row.quantity : row.byte_ms;
    if (value === null) return unknown;
    const quantity = BigInt(value);
    amounts.push(
      BigDecimal.multiply(
        BigDecimal.fromStringUnsafe(rate.perUnit),
        BigDecimal.fromBigInt(quantity),
      ),
    );
    lines.push({
      version: rate.version,
      effectiveAt: rate.effectiveAt,
      perUnit: rate.perUnit,
      since: row.since,
      until: row.until,
      sourceVersion: row.version,
      quantity,
    });
  }
  return {
    usage,
    estimate: {
      kind: "listPriceBeforeAllowances" as const,
      coverage: usage.coverage,
      currency,
      unit: pricedUnit(meter),
      amount: BigDecimal.format(BigDecimal.sumAll(amounts)),
      lines,
    },
  };
});
