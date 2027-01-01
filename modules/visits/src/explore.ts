import { keepVisitsFrom } from "@repo/definition/hosting";
import { addDays, dayOf, daysBetween } from "@repo/definition/time";
import { wireMoney } from "@repo/definition/wire";
import * as Schema from "effect/Schema";

import type { EventName, Exploration, Group, Match, Query, Series } from "./questions.ts";
import type { Event } from "./report.ts";

export type Fact = Pick<
  Event,
  | "local_day"
  | "time_zone"
  | "observed_ms"
  | "route"
  | "country"
  | "referrer"
  | "event_kind"
  | "event_name"
  | "properties"
  | "campaign"
  | "anonymous_id"
  | "account_key"
  | "currency"
  | "amount_minor"
> & { readonly hits: number };

const choices = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Record(
      Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_-]{0,63}$/u)),
      Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_-]{0,63}$/u)),
    ),
  ),
);

interface Activity extends Fact {
  readonly event: EventName;
  readonly values: Readonly<Record<string, string>>;
}

function valueOf(row: Activity, by: Group) {
  switch (by) {
    case "event":
      return row.event;
    case "day":
      return row.local_day;
    case "page":
      return row.route || null;
    case "name":
      return row.event_name;
    case "country":
      return row.country || null;
    case "referrer":
      return row.referrer || null;
    case "campaign":
      return row.campaign;
    case "currency":
      return row.currency;
    default: {
      const key = by.slice("property.".length);
      return Object.hasOwn(row.values, key) ? (row.values[key] ?? null) : null;
    }
  }
}

function matches(row: Activity, { event, filter }: Match) {
  return (!event || row.event === event) && (!filter || valueOf(row, filter.by) === filter.value);
}

function histories(rows: readonly Activity[]) {
  const accounts = new Map<string, string>();
  for (const { anonymous_id: browser, account_key: account } of rows) {
    if (!browser || !account) continue;
    const prior = accounts.get(browser);
    if (prior && prior !== account) throw new Error("Ambiguous reporting history.");
    accounts.set(browser, account);
  }
  const linked = new Map<string, Activity[]>();
  const unlinked: Activity[] = [];
  for (const row of rows) {
    if (!row.anonymous_id) {
      unlinked.push(row);
      continue;
    }
    const account = accounts.get(row.anonymous_id);
    const key = account ? "account:" + account : "browser:" + row.anonymous_id;
    const path = linked.get(key) ?? [];
    path.push(row);
    linked.set(key, path);
  }
  for (const path of linked.values())
    path.sort((a, b) => a.observed_ms - b.observed_ms || a.event.localeCompare(b.event));
  return { linked, unlinked };
}

function groups() {
  const groups = new Map<string | null, { count: number; amounts: Map<string, number> }>();
  function add(label: string | null, row?: Activity) {
    const group = groups.get(label) ?? { count: 0, amounts: new Map<string, number>() };
    group.count += row?.hits ?? 1;
    if (row?.event === "order.paid") {
      if (!row.currency || row.amount_minor === null) throw new Error("Incomplete order total.");
      const total = (group.amounts.get(row.currency) ?? 0) + row.amount_minor;
      if (!Number.isSafeInteger(total)) throw new Error("Order total out of range.");
      group.amounts.set(row.currency, total);
    }
    groups.set(label, group);
  }
  function result(chronological = false): Series {
    const ordered = [...groups].sort(
      ([a, x], [b, y]) =>
        (chronological ? 0 : y.count - x.count) || (a ?? "").localeCompare(b ?? ""),
    );
    const rows = ordered.slice(0, chronological ? 92 : 20).map(([label, { count, amounts }]) => ({
      label,
      count,
      paid: [...amounts]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([currency, amount]) => wireMoney(amount, currency)),
    }));
    return { rows, omitted: groups.size - rows.length };
  }
  return { add, result };
}

function describe(path: readonly Activity[], first: Activity) {
  return (
    path
      .slice(0, 8)
      .map((row, index) => {
        const previous = path[index - 1];
        const step = previous?.observed_ms === row.observed_ms ? " + " : previous ? " → " : "";
        const detail = row.route || row.event_name;
        const day = daysBetween(first.local_day, row.local_day);
        return (
          step +
          (day && previous?.local_day !== row.local_day ? "+" + day + "d " : "") +
          row.event +
          (detail && row.event_kind !== "custom" ? " " + detail : "")
        );
      })
      .join("") + (path.length > 8 ? " …" : "")
  );
}

function report(
  card: Query["cards"][number],
  all: readonly Activity[],
  { linked, unlinked }: ReturnType<typeof histories>,
  lastComplete: string,
): Series {
  const { add, result } = groups();
  switch (card.kind) {
    case "counts":
      for (const row of all) if (matches(row, card.match)) add(valueOf(row, card.by), row);
      return result(card.by === "day");
    case "attribution":
      for (const row of unlinked) if (matches(row, card.match)) add(null, row);
      for (const path of linked.values()) {
        let first: Activity | undefined;
        for (const row of path) {
          if (matches(row, card.match))
            add(first && first.observed_ms < row.observed_ms ? valueOf(first, card.by) : null, row);
          if (!first && row.event === "page.view" && valueOf(row, card.by)) first = row;
        }
      }
      return result();
    case "journeys":
      for (const path of linked.values()) {
        const at = path.findIndex((row) => matches(row, card.start));
        const first = path[at];
        if (first) add(describe(path.slice(at), first));
      }
      return result();
    case "funnel": {
      const rows = card.steps.map(({ event }) => ({ label: event ?? null, count: 0, paid: [] }));
      for (const path of linked.values()) {
        let step = 0;
        let after = -Infinity;
        for (const row of path) {
          const next = card.steps[step];
          const total = rows[step];
          if (!next || !total) break;
          if (row.observed_ms > after && matches(row, next)) {
            total.count++;
            step++;
            after = row.observed_ms;
          }
        }
      }
      return { rows, omitted: 0 };
    }
    case "retention": {
      const cohorts = new Map<string, { count: number; eligible: number }>();
      for (const path of linked.values()) {
        const first = path.find((row) => matches(row, card.start));
        if (!first) continue;
        const day = first.local_day;
        const target = addDays(day, card.days);
        if (target > lastComplete) continue;
        const cohort = cohorts.get(day) ?? { count: 0, eligible: 0 };
        cohort.eligible++;
        if (
          path.some(
            (row) =>
              row.observed_ms > first.observed_ms &&
              row.local_day === target &&
              matches(row, card.returning),
          )
        )
          cohort.count++;
        cohorts.set(day, cohort);
      }
      return {
        rows: [...cohorts]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([label, cohort]) => ({ label, ...cohort, paid: [] })),
        omitted: 0,
      };
    }
  }
}

export function explorationWindow({ first, last }: Query, timeZone: string, now: number) {
  const today = dayOf(now, timeZone);
  if (first < keepVisitsFrom(today) || last > today) return;
  return { first, last, start: addDays(first, -1), end: addDays(last, 1), today, timeZone, now };
}
export type ExplorationWindow = NonNullable<ReturnType<typeof explorationWindow>>;

export function explore(
  { first, last, start, end, today, timeZone, now }: ExplorationWindow,
  cards: Query["cards"],
  facts: readonly Fact[],
  identity: boolean,
): Exploration {
  const covered = new Set<string>();
  let mixedTimeZones = false;
  let latestAt: number | null = null;
  const all: Activity[] = [];
  const events = new Set<EventName>();
  const properties = new Set<string>();
  for (const row of facts) {
    if (row.time_zone !== timeZone) mixedTimeZones = true;
    covered.add(row.local_day);
    if (row.local_day < first || row.local_day > last) continue;
    latestAt = Math.max(latestAt ?? 0, row.observed_ms);
    if (row.event_kind === "check") continue;
    const event: EventName =
      row.event_kind === "custom" ? `custom.${row.event_name}` : row.event_kind;
    const values = row.properties === null ? {} : choices(row.properties);
    for (const name of Object.keys(values)) properties.add(name);
    events.add(event);
    all.push({ ...row, event, values });
  }
  const paths = identity
    ? histories(all)
    : { linked: new Map<string, Activity[]>(), unlinked: all };
  const closed = last === today ? addDays(last, -1) : last;
  return {
    status:
      !mixedTimeZones && last < today && covered.size === daysBetween(start, end) + 1
        ? "ready"
        : "partial",
    timeZone,
    mixedTimeZones,
    latestAt,
    refreshedAt: now,
    linked: identity,
    events: [...events].sort(),
    properties: [...properties].sort(),
    series: cards.map((card) => report(card, all, paths, closed)),
  };
}
