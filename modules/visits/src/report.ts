import { dayOf, firstOfMonth, addDays } from "@repo/definition/time";
import * as Data from "effect/Data";

import type { Period, Report } from "./contract.ts";
import type { Observation } from "./events.ts";

export function windowOf(period: Period, timeZone: string, now: number) {
  const today = dayOf(now, timeZone);
  const length = { today: 1, week: 7, month: 30, year: 12 }[period];
  const boundary =
    period === "year" ? firstOfMonth(today) : period === "today" ? addDays(today, 1) : today;
  const step = (index: number) =>
    period === "year" ? firstOfMonth(boundary, index) : addDays(boundary, index);
  const previous = step(-2 * length);
  return {
    period,
    timeZone,
    now,
    length,
    step,
    previous,
    first: step(-length),
    last: addDays(boundary, -1),
    until: step(0),
    // A collection check on either side distinguishes a whole quiet day from a gap.
    start: addDays(previous, -1),
    end: addDays(today, 1),
  };
}

export type Window = ReturnType<typeof windowOf>;

export function eventOf(event: Observation | null, timeZone: string, now: number) {
  const view = event && "arrival" in event ? event : null;
  const action = event && "kind" in event ? event : null;
  const paid = action?.kind === "order.paid" ? action : null;
  const website = view?.arrival?.website ?? "";
  const country = view?.arrival?.country ?? "";
  return {
    local_day: dayOf(now, timeZone),
    time_zone: timeZone,
    observed_ms: now,
    route: event && "page" in event ? event.page : "",
    event_kind: action?.kind ?? (view ? ("page.view" as const) : ("check" as const)),
    event_name:
      action && "target" in action
        ? action.target
        : action?.kind === "form.submitted"
          ? action.form
          : action?.kind === "custom"
            ? action.name
            : null,
    properties: action?.kind === "custom" ? JSON.stringify(action.properties) : null,
    campaign: view?.campaign ?? null,
    anonymous_id: event?.anonymous ?? null,
    account_key: event?.account ?? null,
    order_id: paid?.order ?? null,
    amount_minor: paid?.amount ?? null,
    currency: paid?.currency ?? null,
    page_view: view ? 1 : 0,
    arrival: view?.arrival ? 1 : 0,
    referrer: website,
    referred: website ? 1 : 0,
    country,
    located: country ? 1 : 0,
  };
}

export type Event = ReturnType<typeof eventOf>;
export type Dimension = "route" | "country" | "referrer";
export interface Day {
  readonly local_day: string;
  readonly first_zone: string;
  readonly last_zone: string;
  readonly latest: number;
  readonly views: number;
  readonly visits: number;
  readonly referred: number;
  readonly located: number;
}

export function missing(window: Window, status: "disabled" | "unavailable"): Report {
  const { first, last, timeZone } = window;
  return {
    first,
    last,
    timeZone,
    status,
    refreshedAt: null,
    stale: false,
    latestAt: null,
    mixedTimeZones: false,
    now: null,
    before: null,
    points: [],
    pages: [],
    countries: [],
    websites: [],
    unknownCountry: null,
    direct: null,
  };
}

type Ranking = Report["pages"];

export class InconsistentTotals extends Data.TaggedError("InconsistentTotals") {}

function withOther(ranked: Ranking, total: number) {
  const rest = total - ranked.reduce((sum, row) => sum + row.count, 0);
  if (rest < 0 || (rest > 0 && ranked.length < 10)) throw new InconsistentTotals();
  return rest > 0 ? [...ranked, { name: "", count: rest }] : ranked;
}

export function reportOf(
  window: Window,
  days: readonly Day[],
  ranks: Record<Dimension, Ranking>,
): Report {
  const { first, last, timeZone, now, length, step, previous, until } = window;
  const byDay = new Map(days.map((row) => [row.local_day, row]));
  const sameZone = (row: Day) => row.first_zone === timeZone && row.last_zone === timeZone;
  const covered = (day: string) => {
    const row = byDay.get(day);
    return row !== undefined && sameZone(row);
  };
  function total(start: string, end: string) {
    let views = 0,
      visits = 0,
      referred = 0,
      located = 0;
    let complete = covered(end);
    complete &&= covered(addDays(start, -1));
    for (let day = start; day < end; day = addDays(day, 1)) {
      const row = byDay.get(day);
      if (row) {
        views += row.views;
        visits += row.visits;
        referred += row.referred;
        located += row.located;
      }
      complete &&= row !== undefined && sameZone(row);
    }
    return { complete, counts: complete || views ? { views, visits } : null, referred, located };
  }
  const current = total(first, until);
  const earlier = total(previous, first);
  const before = current.complete && earlier.complete ? earlier.counts : null;
  const points = Array.from({ length }, (_, index) => {
    const day = step(index - length);
    const { counts } = total(day, step(index - length + 1));
    const prior = index - 2 * length;
    return {
      day,
      views: counts?.views ?? null,
      visits: counts?.visits ?? null,
      before: before ? (total(step(prior), step(prior + 1)).counts?.visits ?? null) : null,
    };
  });
  const visits = current.counts?.visits;
  return {
    first,
    last,
    timeZone,
    mixedTimeZones: days.some((row) => !sameZone(row)),
    refreshedAt: now,
    stale: false,
    latestAt: days.length ? Math.max(...days.map((row) => row.latest)) : null,
    status: current.complete ? "ready" : "partial",
    now: current.counts,
    before,
    points,
    pages: withOther(ranks.route, current.counts?.views ?? 0),
    websites: withOther(ranks.referrer, current.referred),
    countries: withOther(ranks.country, current.located),
    direct: visits === undefined ? null : visits - current.referred,
    unknownCountry: visits === undefined ? null : visits - current.located,
  };
}

/** A check can arrive even when a view failed earlier that day. */
export function withGaps(
  report: Report,
  window: Window,
  gaps: readonly { first: string; last: string; timeZone: string }[],
): Report {
  const { first, previous, until, timeZone, step, length } = window;
  const missing = gaps.filter((gap) => gap.last >= previous && gap.first < until);
  if (!missing.length) return report;
  const current = missing.some((gap) => gap.last >= first);
  const unknown = current && !report.now?.views;
  return {
    ...report,
    mixedTimeZones: report.mixedTimeZones || missing.some((gap) => gap.timeZone !== timeZone),
    status: current ? "partial" : report.status,
    now: unknown ? null : report.now,
    direct: unknown ? null : report.direct,
    unknownCountry: unknown ? null : report.unknownCountry,
    before: null,
    points: report.points.map(({ day, views, visits }, index) => {
      const end = step(index - length + 1);
      const lost = !views && missing.some((gap) => gap.first < end && gap.last >= day);
      return { day, views: lost ? null : views, visits: lost ? null : visits, before: null };
    }),
  };
}
