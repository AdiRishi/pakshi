import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";

import { Database, transaction } from "../database/database.ts";
import { rowsOf } from "../database/rows.ts";
import { currencyCode, decimal, nonnegative, signedDecimal } from "./values.ts";

interface Interval {
  readonly account: string;
  readonly source: string;
  readonly metric: string;
  readonly unit: string;
  readonly since: number;
  readonly until: number;
}

type Quantity = Interval & { readonly kind: "usage" };
export type ProviderCharge = Interval & { readonly kind: "charge"; readonly currency: string };
type Charge =
  | ProviderCharge
  | (Interval & { readonly kind: "fixedFee"; readonly currency: string });
export type ProviderKey = Quantity | Charge;

const status = Schema.Literals(["complete", "partial", "denied", "unsupported", "empty", "failed"]);

export type ProviderObservation = { readonly observedAt: number } & (
  | (Quantity & { readonly status: "complete"; readonly quantity: number | string })
  | (Charge & { readonly status: "complete"; readonly amount: string })
  | (ProviderKey & { readonly status: Exclude<typeof status.Type, "complete"> })
);

const observations = rowsOf(
  Schema.Struct({
    observedAt: Schema.Int,
    status,
    quantity: Schema.NullOr(Schema.Int),
    amount: Schema.NullOr(Schema.String),
  }),
);

function match(sql: SqlClient, key: ProviderKey) {
  return sql`account = ${key.account} AND source = ${key.source} AND metric = ${key.metric}
    AND unit = ${key.unit} AND since = ${key.since} AND until = ${key.until}
    AND kind = ${key.kind} AND currency = ${key.kind === "usage" ? "" : key.currency}`;
}

/** One operator refresh of one metric over its entire billing interval. */
export const recordProvider = Effect.fn("recordProvider")(function* (reading: ProviderObservation) {
  const { account, source, metric, unit, since, until, kind, observedAt, status } = reading;
  if (
    !account ||
    !source ||
    !metric ||
    !unit ||
    !nonnegative(since) ||
    !nonnegative(until) ||
    since >= until ||
    until - since > 31 * 86_400_000 ||
    !nonnegative(observedAt) ||
    observedAt < until ||
    (kind !== "usage" && !currencyCode(reading.currency))
  )
    return "invalid" as const;
  // Fractional provider units use the decimal column. Only exact integer counts can be allocated.
  const value = status !== "complete" ? null : kind === "usage" ? reading.quantity : reading.amount;
  const quantity = typeof value === "number" ? value : null;
  const amount = typeof value === "string" ? value : null;
  const validDecimal = kind === "charge" ? signedDecimal : decimal;
  if (status === "complete" && (quantity !== null ? !nonnegative(quantity) : !validDecimal(amount)))
    return "invalid" as const;

  const { sql } = yield* Database;
  const [old] = yield* observations(sql`SELECT observedAt, status, quantity, amount
    FROM pakshi_provider_observations WHERE ${match(sql, reading)} AND observedAt = ${observedAt}`);
  if (old)
    return old.status === status && old.quantity === quantity && old.amount === amount
      ? ("replay" as const)
      : ("conflict" as const);
  const currency = kind === "usage" ? "" : reading.currency;
  yield* sql`INSERT INTO pakshi_provider_observations ${sql.insert({
    account,
    source,
    metric,
    unit,
    since,
    until,
    kind,
    currency,
    observedAt,
    status,
    quantity,
    amount,
  })}`;
  return "saved" as const;
}, transaction);

/** Operator only. A correction supersedes an interval as of its observation time. */
export const readProvider = Effect.fn("readProvider")(function* (
  key: ProviderKey,
  asOf: number,
  freshSince: number = 0,
) {
  const { sql } = yield* Database;
  const query = sql`SELECT observedAt, status, quantity, amount FROM pakshi_provider_observations
    WHERE ${match(sql, key)} AND observedAt <= ${asOf}`;
  const [latest] = yield* observations(sql`${query} ORDER BY observedAt DESC LIMIT 1`);
  const good =
    latest && latest.status !== "complete"
      ? (yield* observations(
          sql`${query} AND status = 'complete' ORDER BY observedAt DESC LIMIT 1`,
        ))[0]
      : latest;
  const common = {
    coverage: !good
      ? "unavailable"
      : latest?.status !== "complete" || good.observedAt < freshSince
        ? "stale"
        : "complete",
    lastAttempt: latest ? { status: latest.status, observedAt: latest.observedAt } : null,
    observedAt: good?.observedAt ?? null,
    ageMs: good ? asOf - good.observedAt : null,
  } as const;
  const { account, source, metric, unit, since, until, kind } = key;
  const interval = { account, source, metric, unit, since, until, ...common };
  return kind === "usage"
    ? ({ ...interval, kind, quantity: good?.quantity ?? good?.amount ?? null } as const)
    : ({ ...interval, kind, currency: key.currency, amount: good?.amount ?? null } as const);
}, transaction);
