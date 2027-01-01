import { chunksOf } from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Database, transaction } from "../database/database.ts";
import { rowsOf } from "../database/rows.ts";
import { measurements, type Meter } from "./catalog.ts";
import { midnightAfter, sourceOf, type UsagePeriod } from "./period.ts";
import { lastRestore, storedReading } from "./tables.ts";

export class UsageRangeInvalid extends Schema.TaggedError<
  UsageRangeInvalid,
  { readonly brand: unique symbol }
>("@repo/module/UsageRangeInvalid")("UsageRangeInvalid", {
  reason: Schema.Literals(["overlap", "tooManyDays", "overflow"]),
}) {}

const batchSize = 400;
// A 31-day month for 25 sites and 50 previews, with one extra split per environment.
const maxIntervals = 75 * 32;

const summaries = rowsOf(
  Schema.Struct({
    ...storedReading,
    installation: Schema.String,
    project: Schema.String,
    preview: Schema.String,
    since: Schema.Int,
    expected: Schema.Int,
    failed_at: Schema.NullOr(Schema.Int),
  }),
);

export function seriesOf(source: { installation: string; project: string; preview: string }) {
  return JSON.stringify([source.installation, source.project, source.preview]);
}

export const usageRows = Effect.fnUntraced(function* (
  meter: Meter,
  periods: readonly UsagePeriod[],
  freshSince: number = 0,
  local?: { readonly restore: Effect.Success<typeof lastRestore> },
) {
  if (periods.length > maxIntervals) return yield* new UsageRangeInvalid({ reason: "tooManyDays" });
  const definition = measurements[meter];
  const days = [];
  let incomplete = false;
  const ranges = new Map<string, { until: number; count: number }>();
  for (const period of periods.toSorted((a, b) => a.since - b.since)) {
    const source = sourceOf(period);
    if (!source || source.producer !== definition.producer) {
      incomplete = true;
      continue;
    }
    // Peaks from concurrent inventories need synchronized samples.
    const series = definition.aggregation === "gauge" ? meter : seriesOf(source);
    const previous = ranges.get(series);
    if (previous && period.since < previous.until)
      return yield* new UsageRangeInvalid({ reason: "overlap" });
    let count = previous?.count ?? 0;
    for (let since = period.since; since < period.until; since = midnightAfter(since)) {
      if (days.length >= maxIntervals || count >= batchSize)
        return yield* new UsageRangeInvalid({ reason: "tooManyDays" });
      count++;
      days.push({ ...source, since, until: Math.min(midnightAfter(since), period.until) });
    }
    ranges.set(series, { until: period.until, count });
  }
  const { sql } = yield* Database;
  const rows = [];
  for (const batch of chunksOf(days, batchSize)) {
    const found = yield* summaries(sql`SELECT u.installation, u.project, u.preview,
      u.since, u.until, u.version, d.value ->> 'until' AS expected,
      u.observed_at, u.partial, u.failed_at, u.quantity, u.peak, u.byte_ms
    FROM json_each(${JSON.stringify(batch)}) d CROSS JOIN pakshi_usage u
    WHERE u.installation = d.value ->> 'installation' AND u.project = d.value ->> 'project'
      AND u.organization = d.value ->> 'organization' AND u.ownership = d.value ->> 'ownership'
      AND u.preview = d.value ->> 'preview' AND u.producer = d.value ->> 'producer'
      AND u.meter = ${meter} AND u.since = d.value ->> 'since' AND u.until <= d.value ->> 'until'`);
    rows.push(...found);
  }
  rows.sort((a, b) => a.since - b.since);
  const restore = local
    ? local.restore
    : periods.some(({ scope }) => scope === "local")
      ? yield* lastRestore
      : undefined;
  const reported = new Set(rows.map((row) => row.since));
  const gap =
    restore &&
    days.some(
      (day) =>
        day.installation === "" && day.since < restore.restored_at && !reported.has(day.since),
    )
      ? restore.id
      : null;
  const stale = rows.some((row) => row.failed_at !== null || row.observed_at < freshSince);
  const partial =
    incomplete ||
    rows.length !== days.length ||
    rows.some((row) => row.partial || row.until < row.expected);
  const coverage = !rows.length
    ? "unavailable"
    : partial
      ? "partial"
      : stale
        ? "stale"
        : "complete";
  const common = {
    meter,
    coverage,
    stale,
    gap,
    sourceVersion: days.length === 1 && !incomplete ? (rows[0]?.version ?? null) : null,
    observedAt: rows.length ? Math.min(...rows.map((row) => row.observed_at)) : null,
  } as const;
  if (definition.aggregation === "total") {
    const total = rows.reduce((sum, row) => sum + row.quantity, 0);
    if (!Number.isSafeInteger(total)) return yield* new UsageRangeInvalid({ reason: "overflow" });
    return { rows, usage: { ...common, ...definition, total: rows.length ? total : null } };
  }
  const latest = rows.at(-1);
  let byteMilliseconds: bigint | null = coverage === "complete" ? 0n : null;
  for (const row of rows)
    byteMilliseconds =
      byteMilliseconds === null || row.byte_ms === null
        ? null
        : byteMilliseconds + BigInt(row.byte_ms);
  return {
    rows,
    usage: {
      ...common,
      ...definition,
      current: latest?.quantity ?? null,
      peak: rows.length ? Math.max(...rows.map((row) => row.peak ?? 0)) : null,
      byteMilliseconds,
    },
  };
});

/**
 * Give the authorized, non-overlapping intervals expected from each source, including missing days.
 * Read up to 400 daily intervals per series and 2,400 in total.
 * A single daily interval also gives a restored producer its last accepted version.
 */
export const readUsage = Effect.fn("readUsage")(function* (
  meter: Meter,
  periods: readonly UsagePeriod[],
  freshSince: number = 0,
) {
  return (yield* usageRows(meter, periods, freshSince)).usage;
}, transaction);
