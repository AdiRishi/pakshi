import * as Schema from "effect/Schema";

import { usageDays } from "./wire.ts";

/** Completed UTC days in each of the two windows before today. */
export const UsageDays = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: usageDays.maximum }),
);

const kind = Schema.Literal("listPriceBeforeAllowances");
const Window = Schema.Struct({
  since: Schema.Int,
  until: Schema.Int,
  subtotal: Schema.NullOr(
    Schema.Struct({ kind, amount: Schema.String, partial: Schema.Boolean, stale: Schema.Boolean }),
  ),
});

const Estimate = Schema.Struct({
  kind,
  coverage: Schema.Literals(["complete", "stale"]),
  currency: Schema.String,
  unit: Schema.String,
  amount: Schema.String,
  lines: Schema.Array(
    Schema.Struct({
      version: Schema.String,
      effectiveAt: Schema.Int,
      perUnit: Schema.String,
      since: Schema.Int,
      until: Schema.Int,
      sourceVersion: Schema.Int,
      quantity: Schema.String,
    }),
  ),
});

const reading = {
  coverage: Schema.Literals(["unavailable", "partial", "stale", "complete"]),
  stale: Schema.Boolean,
  gap: Schema.NullOr(Schema.String),
  observedAt: Schema.NullOr(Schema.Int),
  estimate: Schema.NullOr(Estimate),
};
const total = { total: Schema.NullOr(Schema.Int) };
const gauge = { current: Schema.NullOr(Schema.Int), peak: Schema.NullOr(Schema.Int) };
const Observation = Schema.Union([
  Schema.Struct({ ...reading, ...total }),
  Schema.Struct({ ...reading, ...gauge, byteMilliseconds: Schema.NullOr(Schema.String) }),
]);
const amount = Schema.NullOr(Schema.String);
const Change = Schema.Union([
  Schema.Struct({ ...total, amount }),
  Schema.Struct({ ...gauge, amount }),
]);

/** Half-open windows in UTC milliseconds. Decimal amounts and storage integrals stay exact. */
export const UsageReport = Schema.Struct({
  currency: Schema.String,
  restoredAt: Schema.NullOr(Schema.Int),
  today: Window,
  latestCompleted: Window,
  previousCompleted: Window,
  meters: Schema.Array(
    Schema.Struct({
      meter: Schema.String,
      producer: Schema.String,
      feature: Schema.String,
      label: Schema.String,
      unit: Schema.String,
      aggregation: Schema.Literals(["total", "gauge"]),
      today: Observation,
      latestCompleted: Observation,
      previousCompleted: Observation,
      change: Schema.NullOr(Change),
    }),
  ),
});
