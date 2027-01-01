import { day } from "@repo/definition/time";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { Database, transaction } from "../database/database.ts";
import { rowsOf } from "../database/rows.ts";
import { measurements, type Meter } from "./catalog.ts";
import { midnightOf, type UsagePeriod } from "./period.ts";
import { estimateRows } from "./prices.ts";
import { usageRows } from "./read.ts";
import { lastRestore } from "./tables.ts";

type Window = Pick<UsagePeriod, "since" | "until">;

type Hosted = {
  readonly scope: Exclude<UsagePeriod["scope"], "local" | null>;
  readonly since: number;
};

const readWindow = Effect.fnUntraced(function* (
  meter: Meter,
  window: Window,
  currency: string,
  restore: Effect.Success<typeof lastRestore>,
  hosted: Hosted | undefined,
  freshSince = 0,
) {
  const period: UsagePeriod = {
    ...window,
    producer: measurements[meter].producer,
    scope: hosted?.scope ?? "local",
  };
  const cut = restore?.restored_at;
  const periods: UsagePeriod[] = [];
  if (hosted && hosted.since > window.since) {
    periods.push({ ...period, scope: null, until: Math.min(hosted.since, window.until) });
    if (hosted.since < window.until) periods.push({ ...period, since: hosted.since });
  } else if (cut !== undefined && window.since < cut && cut < window.until) {
    periods.push({ ...period, until: cut }, { ...period, since: cut });
  } else periods.push(period);
  const rows = yield* usageRows(meter, periods, freshSince, { restore });
  const { usage, estimate } = yield* estimateRows(rows, currency);
  const { coverage, stale, gap, observedAt } = usage;
  const common = {
    coverage,
    stale,
    gap,
    observedAt,
    estimate: estimate && {
      ...estimate,
      lines: estimate.lines.map((line) => ({ ...line, quantity: line.quantity.toString() })),
    },
  };
  if (usage.aggregation === "total") return { ...common, total: usage.total };
  return {
    ...common,
    current: usage.current,
    peak: usage.peak,
    byteMilliseconds: usage.byteMilliseconds?.toString() ?? null,
  };
});

type Observation = Effect.Success<ReturnType<typeof readWindow>>;

function difference(latest: number | null, previous: number | null) {
  return latest === null || previous === null ? null : latest - previous;
}

function change(latest: Observation, previous: Observation) {
  if (latest.coverage !== "complete" || previous.coverage !== "complete") return null;
  const amount =
    latest.estimate && previous.estimate
      ? BigDecimal.format(
          BigDecimal.subtract(
            BigDecimal.fromStringUnsafe(latest.estimate.amount),
            BigDecimal.fromStringUnsafe(previous.estimate.amount),
          ),
        )
      : null;
  if ("total" in latest && "total" in previous)
    return { total: difference(latest.total, previous.total), amount };
  if ("current" in latest && "current" in previous)
    return {
      current: difference(latest.current, previous.current),
      peak: difference(latest.peak, previous.peak),
      amount,
    };
  return null;
}

function subtotal(observations: Observation[]) {
  const known = observations.flatMap(({ estimate }) => (estimate ? [estimate] : []));
  const first = known[0];
  if (!first) return null;
  return {
    kind: first.kind,
    amount: BigDecimal.format(
      BigDecimal.sumAll(known.map(({ amount }) => BigDecimal.fromStringUnsafe(amount))),
    ),
    partial: known.length !== observations.length,
    stale: known.some(({ coverage }) => coverage === "stale"),
  };
}

export function usageWindows(now: number, days: number) {
  const today = { since: midnightOf(now), until: now + 1 };
  const latestCompleted = { since: today.since - days * day, until: today.since };
  const previousCompleted = {
    since: latestCompleted.since - days * day,
    until: latestCompleted.since,
  };
  return { today, latestCompleted, previousCompleted };
}

type Options = {
  readonly now: number;
  readonly days: number;
  readonly currency: string;
  readonly freshSince: number;
};

const siteMeters = Struct.keys(measurements).filter(
  (meter) => measurements[meter].visibility === "site",
);
const candidates = JSON.stringify(
  siteMeters.map((meter) => ({ meter, producer: measurements[meter].producer })),
);
const meterRows = rowsOf(Schema.Struct({ meter: Schema.Literals(siteMeters) }));

// Probe the primary key for each visible meter before expanding days for a whole installation.
const activeMeters = Effect.fnUntraced(function* (hosted: Hosted | undefined, window: Window) {
  const scope = hosted?.scope;
  const since = Math.max(hosted?.since ?? window.since, window.since);
  const { sql } = yield* Database;
  const found = yield* meterRows(sql`SELECT m.value ->> 'meter' AS meter
    FROM json_each(${candidates}) m
    WHERE (${hosted ? 0 : 1} AND m.value ->> 'producer' != 'turnstile' AND m.value ->> 'meter' != 'builds.stored')
      OR EXISTS (SELECT 1 FROM pakshi_usage
      WHERE installation = ${scope?.installation ?? ""} AND project = ${scope?.projectId ?? ""}
        AND organization = ${scope?.organizationId ?? ""} AND ownership = ${scope?.ownership ?? 0}
        AND preview = ${scope?.previewId ?? ""} AND producer = m.value ->> 'producer'
        AND meter = m.value ->> 'meter' AND since >= ${since} AND since < ${window.until})`);
  return found.map(({ meter }) => meter);
});

/** Compare adjacent windows of whole UTC days. Only today uses the freshness cutoff. */
const readReport = Effect.fnUntraced(function* (
  { now, days, currency, freshSince }: Options,
  hosted?: Hosted,
) {
  const { today, latestCompleted, previousCompleted } = usageWindows(now, days);
  const restore = hosted ? undefined : yield* lastRestore;
  const available = yield* activeMeters(hosted, {
    since: previousCompleted.since,
    until: today.until,
  });
  const meters = [];
  for (const meter of available) {
    const { producer, feature, label, unit, aggregation } = measurements[meter];
    const latest = yield* readWindow(meter, latestCompleted, currency, restore, hosted);
    const previous = yield* readWindow(meter, previousCompleted, currency, restore, hosted);
    meters.push({
      meter,
      producer,
      feature,
      label,
      unit,
      aggregation,
      today: yield* readWindow(meter, today, currency, restore, hosted, freshSince),
      latestCompleted: latest,
      previousCompleted: previous,
      change: change(latest, previous),
    });
  }
  return {
    currency,
    restoredAt: restore?.restored_at ?? null,
    today: { ...today, subtotal: subtotal(meters.map((m) => m.today)) },
    latestCompleted: {
      ...latestCompleted,
      subtotal: subtotal(meters.map((m) => m.latestCompleted)),
    },
    previousCompleted: {
      ...previousCompleted,
      subtotal: subtotal(meters.map((m) => m.previousCompleted)),
    },
    meters,
  };
});

/** For a standalone administrator, including gaps after a restore. */
export const readLocalUsageReport = Effect.fn("readLocalUsageReport")(function* (options: Options) {
  return yield* readReport(options);
}, transaction);

/** For one verified ownership period. Never compare a clipped window as a full period. */
export const readHostedUsageReport = Effect.fn("readHostedUsageReport")(function* (
  options: Options,
  hosted: Hosted,
) {
  return yield* readReport(options, hosted);
}, transaction);
