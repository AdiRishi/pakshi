import { keepVisitsFrom } from "@repo/definition/hosting";

import { explore, explorationWindow } from "./explore.ts";
import type { Exploration, Query } from "./questions.ts";
import { type Day, type Dimension, type Event, reportOf, type Window } from "./report.ts";

/** A local or preview Runtime owns its sample until it stops or reaches the sample limit. */
export function simulation() {
  let events: Event[] = [];
  let lastDay = "";
  let discarded = "";
  function send(event: Event) {
    if (event.local_day !== lastDay) {
      lastDay = event.local_day;
      const floor = keepVisitsFrom(lastDay);
      events = events.filter((row) => row.local_day >= floor);
    }
    if (events.length >= 10_000) {
      for (const row of events.splice(0, 1000)) {
        if (row.local_day > discarded) discarded = row.local_day;
      }
    }
    events.push(event);
  }
  function read(window: Window) {
    const { first, until, start, end, now } = window;
    if (discarded >= start) throw new Error("The local visits sample is full.");
    const days = new Map<string, Day>();
    const ranks = {
      route: new Map<string, number>(),
      country: new Map<string, number>(),
      referrer: new Map<string, number>(),
    };
    for (const event of events) {
      const { local_day: day, time_zone: zone, observed_ms: time } = event;
      if (event.event_kind !== "page.view" && event.event_kind !== "check") continue;
      if (day < start || day >= end || time > now) continue;
      const row = days.get(day);
      days.set(day, {
        local_day: day,
        first_zone: row?.first_zone ?? zone,
        last_zone: row && row.last_zone !== row.first_zone ? row.last_zone : zone,
        latest: Math.max(row?.latest ?? 0, time),
        views: (row?.views ?? 0) + event.page_view,
        visits: (row?.visits ?? 0) + event.arrival,
        referred: (row?.referred ?? 0) + event.referred,
        located: (row?.located ?? 0) + event.located,
      });
      if (event.page_view && day >= first && day < until) {
        for (const dimension of ["route", "country", "referrer"] as const) {
          const name = event[dimension];
          const counts = ranks[dimension];
          if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
        }
      }
    }
    const top = (dimension: Dimension) =>
      [...ranks[dimension]]
        .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1))
        .slice(0, 10)
        .map(([name, count]) => ({ name, count }));
    return reportOf(window, [...days.values()], {
      route: top("route"),
      country: top("country"),
      referrer: top("referrer"),
    });
  }
  function analyse(query: Query, zone: string, identity: boolean, now: number): Exploration {
    const window = explorationWindow(query, zone, now);
    if (!window) return { status: "outside_history", series: null };
    if (discarded >= window.start) return { status: "too_large", series: null };
    const facts = events
      .filter(
        (row) =>
          row.local_day >= window.start && row.local_day <= window.end && row.observed_ms <= now,
      )
      .map((row) => ({ ...row, hits: 1 }));
    return explore(window, query.cards, facts, identity);
  }
  return { send, read, analyse };
}
