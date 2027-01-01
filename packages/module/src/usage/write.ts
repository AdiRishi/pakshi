import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";

import { Database, type SiteStorage, transaction } from "../database/database.ts";
import { rowsOf } from "../database/rows.ts";
import { measurements, type Meter, type Reading } from "./catalog.ts";
import { midnightAfter, midnightOf, sourceOf, type UsagePeriod } from "./period.ts";
import { lastRestore, storedReading } from "./tables.ts";
import { nonnegative } from "./values.ts";

const previous = rowsOf(Schema.Struct(storedReading));

function match(
  sql: SqlClient,
  source: NonNullable<ReturnType<typeof sourceOf>>,
  meter: Meter,
  since: number,
) {
  return sql`installation = ${source.installation} AND project = ${source.project}
      AND organization = ${source.organization} AND ownership = ${source.ownership}
      AND preview = ${source.preview} AND producer = ${source.producer} AND meter = ${meter} AND since = ${since}`;
}

function values(reading: Reading, period: UsagePeriod) {
  const { meter, version, observedAt, coverage } = reading;
  if (
    !Object.hasOwn(measurements, meter) ||
    !nonnegative(version) ||
    !nonnegative(observedAt) ||
    observedAt < period.until ||
    period.until > midnightAfter(period.since)
  )
    return null;
  const definition = measurements[meter];
  if (definition.producer !== period.producer || definition.unit !== reading.unit) return null;
  const base = {
    version,
    observed_at: observedAt,
    until: period.until,
    partial: Number(coverage === "partial"),
  };
  if ("total" in reading)
    return definition.aggregation === "total" && nonnegative(reading.total)
      ? { ...base, quantity: reading.total, peak: null, byte_ms: null }
      : null;
  const { current, peak, byteMilliseconds } = reading;
  if (
    definition.aggregation !== "gauge" ||
    !nonnegative(current) ||
    !nonnegative(peak) ||
    current > peak ||
    (byteMilliseconds !== null &&
      (coverage !== "complete" ||
        byteMilliseconds < 0n ||
        byteMilliseconds > BigInt(peak) * BigInt(period.until - period.since)))
  )
    return null;
  return { ...base, quantity: current, peak, byte_ms: byteMilliseconds?.toString() ?? null };
}

/** Bind trusted identity separately from the cumulative reading. Never pass a site payload as a period. */
export const recordUsage = Effect.fn("recordUsage")(function* (
  period: UsagePeriod,
  reading: Reading,
  reconciled?: { readonly restoreId: string; readonly lastVersion: number },
) {
  const source = sourceOf(period);
  if (!source) return "unassigned" as const;
  const next = values(reading, period);
  if (!next) return "invalid" as const;
  const { sql } = yield* Database;
  const { meter } = reading;
  const { since } = period;
  const [old] =
    yield* previous(sql`SELECT version, observed_at, until, partial, quantity, peak, byte_ms
    FROM pakshi_usage WHERE ${match(sql, source, meter, since)}`);
  if (old) {
    if (next.version < old.version) return "older" as const;
    if (next.version === old.version)
      return Equal.equals(old, next) ? ("replay" as const) : ("conflict" as const);
  } else if (period.scope === "local") {
    const restore = yield* lastRestore;
    if (
      restore &&
      since < restore.restored_at &&
      (reconciled?.restoreId !== restore.id ||
        !nonnegative(reconciled.lastVersion) ||
        next.version <= reconciled.lastVersion ||
        next.observed_at < restore.restored_at)
    )
      return "needsRefresh" as const;
  }
  yield* sql`INSERT INTO pakshi_usage ${sql.insert({ ...source, meter, since, ...next })}
    ON CONFLICT DO UPDATE SET version = excluded.version, observed_at = excluded.observed_at,
      until = excluded.until, partial = excluded.partial, quantity = excluded.quantity,
      peak = excluded.peak, byte_ms = excluded.byte_ms,
      failed_at = CASE WHEN failed_at > excluded.observed_at THEN failed_at END`;
  return "saved" as const;
}, transaction);

export type ReportingObservation = { readonly at: number } & (
  | { readonly kind: "jobs"; readonly amount: number }
  | { readonly kind: "accepted"; readonly bytes: number }
  | { readonly kind: "query" }
);

interface Owner {
  readonly scope: Exclude<UsagePeriod["scope"], "local" | null>;
  readonly since: number;
}

type RequestMeter = Extract<
  Meter,
  | "search.remote"
  | `workflow.${string}`
  | "email.attempted"
  | "email.accepted"
  | `turnstile.${string}`
>;

export function recordRequest(
  meter: RequestMeter,
  sql: SiteStorage["sql"],
  at: number,
  owner?: Owner,
) {
  increment(sql, meter, at, 1, owner);
}

export function recordAudio(sql: SiteStorage["sql"], at: number, seconds: number, owner?: Owner) {
  increment(sql, "audio.submitted", at, seconds, owner);
}

export function recordReporting(
  sql: SiteStorage["sql"],
  observations: readonly ReportingObservation[],
  owner?: Owner,
) {
  const days = new Map<
    number,
    { at: number; jobs: number; events: number; bytes: number; queries: number }
  >();
  for (const observation of observations) {
    const { at } = observation;
    const day = midnightOf(at);
    const totals = days.get(day) ?? { at, jobs: 0, events: 0, bytes: 0, queries: 0 };
    totals.at = Math.max(at, totals.at);
    if (observation.kind === "jobs") totals.jobs += observation.amount;
    else if (observation.kind === "query") totals.queries++;
    else {
      totals.events++;
      totals.bytes += observation.bytes;
    }
    days.set(day, totals);
  }
  for (const { at, jobs, events, bytes, queries } of days.values()) {
    if (jobs) increment(sql, "jobs.started", at, jobs, owner);
    if (events) {
      increment(sql, "analytics.events", at, events, owner);
      increment(sql, "analytics.ingested", at, bytes, owner);
    }
    if (queries) increment(sql, "analytics.queries", at, queries, owner);
  }
}

/** Standalone restores and hosted transfers both split the current UTC day. */
function increment(
  sql: SiteStorage["sql"],
  meter:
    | RequestMeter
    | "audio.submitted"
    | "jobs.started"
    | "analytics.events"
    | "analytics.ingested"
    | "analytics.queries",
  at: number,
  quantity: number,
  owner: Owner | undefined,
) {
  const { producer } = measurements[meter];
  const since = Math.max(midnightOf(at), owner?.since ?? 0);
  const until = at + 1;
  const source = sourceOf({ scope: owner?.scope ?? "local", producer, since, until });
  if (!source) return;

  // A restore drops usage. A rewind uses the CLI clock, which can be ahead of this Worker.
  const start = owner
    ? "?"
    : "max(?, coalesce((SELECT restored_at FROM pakshi_restores ORDER BY rowid DESC LIMIT 1), 0))";
  sql.exec(
    `WITH period AS (
       SELECT ${start} AS since,
         ? AS until
     )
     INSERT INTO pakshi_usage
      (installation, project, organization, ownership, preview, producer, meter, since,
       until, version, observed_at, partial, quantity)
     SELECT ?, ?, ?, ?, ?, ?, ?, since, until, 1, until, 1, ? FROM period WHERE since < until
     ON CONFLICT DO UPDATE SET version = version + 1, quantity = quantity + excluded.quantity,
       until = max(until, excluded.until), observed_at = max(observed_at, excluded.observed_at),
       partial = 1, failed_at = CASE WHEN failed_at > excluded.observed_at THEN failed_at END`,
    since,
    until,
    source.installation,
    source.project,
    source.organization,
    source.ownership,
    source.preview,
    producer,
    meter,
    quantity,
  );
}

/** A failed attempt cannot advance the successful version or erase a measurement. */
export const refreshFailed = Effect.fn("refreshFailed")(function* (
  period: UsagePeriod,
  meter: Meter,
  at: number,
) {
  const source = sourceOf(period);
  if (!source || period.until > midnightAfter(period.since) || !nonnegative(at)) return;
  const { sql } = yield* Database;
  yield* sql`UPDATE pakshi_usage SET failed_at = ${at}
    WHERE ${match(sql, source, meter, period.since)}
      AND observed_at < ${at} AND (failed_at IS NULL OR failed_at < ${at})`;
});

/** Point samples establish an observed peak, never an integral or complete daily coverage. */
export function recordInventory(
  sql: SiteStorage["sql"],
  at: number,
  readings: Partial<Record<Extract<Reading, { current: number }>["meter"], number>>,
  owner?: Owner,
) {
  const since = Math.max(midnightOf(at), owner?.since ?? 0);
  const until = at + 1;
  const source = sourceOf({ scope: owner?.scope ?? "local", producer: "inventory", since, until });
  if (!source) return;
  const start = owner
    ? "?"
    : "max(?, coalesce((SELECT restored_at FROM pakshi_restores ORDER BY rowid DESC LIMIT 1), 0))";
  sql.exec(
    `WITH period AS (SELECT ${start} AS since, ? AS until)
     INSERT INTO pakshi_usage
      (installation, project, organization, ownership, preview, producer, meter, since,
       until, version, observed_at, partial, quantity, peak)
     SELECT ?, ?, ?, ?, ?, 'inventory', m.key, since, until, 1, until, 1, m.value, m.value
     FROM period, json_each(?) m WHERE since < until
     ON CONFLICT DO UPDATE SET version = version + 1, quantity = excluded.quantity,
       peak = max(peak, excluded.peak), until = excluded.until, observed_at = excluded.observed_at,
       partial = 1, byte_ms = NULL, failed_at = NULL WHERE excluded.until >= until`,
    since,
    until,
    source.installation,
    source.project,
    source.organization,
    source.ownership,
    source.preview,
    JSON.stringify(readings),
  );
}
