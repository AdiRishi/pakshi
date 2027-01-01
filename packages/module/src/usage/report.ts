import { day } from "@repo/definition/time";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Struct from "effect/Struct";

import { transaction } from "../database/database.ts";
import { measurements, type Meter } from "./catalog.ts";
import { midnightOf, type UsagePeriod } from "./period.ts";
import { estimateRows } from "./prices.ts";
import { usageRows } from "./read.ts";
import { lastRestore } from "./tables.ts";

type Window = Pick<UsagePeriod, "since" | "until">;

const readWindow = Effect.fnUntraced(function* (
  meter: Meter,
  window: Window,
  currency: string,
  restore: Effect.Success<typeof lastRestore>,
  freshSince = 0,
) {
  const period: UsagePeriod = { ...window, producer: measurements[meter].producer, scope: "local" };
  const cut = restore?.restored_at;
  const periods =
    cut !== undefined && window.since < cut && cut < window.until
      ? [
          { ...period, until: cut },
          { ...period, since: cut },
        ]
      : [period];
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

/**
 * For an authorized standalone administrator. Supply the server clock and price currency.
 * Compare adjacent windows of whole UTC days. Only today uses the freshness cutoff.
 * The exclusive end includes starts recorded in the current millisecond.
 */
export const readLocalUsageReport = Effect.fn("readLocalUsageReport")(function* ({
  now,
  days,
  currency,
  freshSince,
}: {
  readonly now: number;
  readonly days: number;
  readonly currency: string;
  readonly freshSince: number;
}) {
  const today = { since: midnightOf(now), until: now + 1 };
  const latestCompleted = { since: today.since - days * day, until: today.since };
  const previousCompleted = {
    since: latestCompleted.since - days * day,
    until: latestCompleted.since,
  };
  const restore = yield* lastRestore;
  const meters = [];
  for (const meter of Struct.keys(measurements)) {
    const { visibility, producer, feature, label, unit, aggregation } = measurements[meter];
    if (visibility !== "site") continue;
    const latest = yield* readWindow(meter, latestCompleted, currency, restore);
    const previous = yield* readWindow(meter, previousCompleted, currency, restore);
    meters.push({
      meter,
      producer,
      feature,
      label,
      unit,
      aggregation,
      today: yield* readWindow(meter, today, currency, restore, freshSince),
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
}, transaction);
