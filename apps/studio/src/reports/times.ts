import { dayOf, type Clock } from "@repo/definition/values";
import * as z from "zod/mini";

import { addDays, fromLocalInput, toLocalInput } from "../format/clock.ts";

export const periods = [
  "today",
  "yesterday",
  "week",
  "lastWeek",
  "month",
  "lastMonth",
  "lastQuarter",
  "year",
  "lastYear",
] as const;
export type Period = (typeof periods)[number];
/** What a report shows if nobody has chosen. */
export const usual: Period = "month";

const Day = z.iso.date();
const Address = z.object({
  time: z.catch(z.optional(z.enum(periods)), undefined),
  /** The first and the last day that somebody chose, in the place of a period. */
  days: z.catch(z.optional(z.tuple([Day, Day])), undefined),
});
export interface TimeAddress {
  readonly time?: Period | undefined;
  readonly days?: readonly [string, string] | undefined;
}
/** The days of a report in its address, so that a link shows the same. */
export const readTimeAddress = (search: z.input<typeof Address>): TimeAddress =>
  Address.parse(search);

const firstOfMonth = (day: string, months = 0) => {
  const date = new Date(`${day.slice(0, 7)}-01`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
};
const mondayOf = (day: string) => addDays(day, -((new Date(day).getUTCDay() + 6) % 7));
const daysBetween = (from: string, until: string) =>
  Math.round((Date.parse(until) - Date.parse(from)) / 86_400_000);

/** The first day of a period, the first one after it, and the first one of the period before. */
function daysOf(
  period: Period,
  today: string,
): readonly [before: string, from: string, until: string] {
  const week = mondayOf(today);
  const month = (back: number) => firstOfMonth(today, -back);
  const intoQuarter = (Number(today.slice(5, 7)) - 1) % 3;
  const intoYear = Number(today.slice(5, 7)) - 1;
  switch (period) {
    case "today":
      return [addDays(today, -1), today, addDays(today, 1)];
    case "yesterday":
      return [addDays(today, -2), addDays(today, -1), today];
    case "week":
      return [addDays(week, -7), week, addDays(week, 7)];
    case "lastWeek":
      return [addDays(week, -14), addDays(week, -7), week];
    case "month":
      return [month(1), month(0), month(-1)];
    case "lastMonth":
      return [month(2), month(1), month(0)];
    case "lastQuarter":
      return [month(intoQuarter + 6), month(intoQuarter + 3), month(intoQuarter)];
    case "year":
      return [month(intoYear + 12), month(intoYear), month(intoYear - 12)];
    case "lastYear":
      return [month(intoYear + 24), month(intoYear + 12), month(intoYear)];
  }
}

export type Unit = "day" | "week" | "month";
const unitFor = (days: number): Unit => (days <= 62 ? "day" : days <= 190 ? "week" : "month");
const nextStep = (day: string, unit: Unit) => {
  if (unit === "day") return addDays(day, 1);
  return unit === "week" ? addDays(mondayOf(day), 7) : firstOfMonth(day, 1);
};

const midnight = (day: string, clock: Clock) =>
  fromLocalInput(`${day}T00:00`, clock) ?? Date.parse(day);

/** Days counted from one of them, such as -1 and 0 for the day before it. */
export const daysFrom = (day: string, from: number, until: number, clock: Clock) => ({
  from: midnight(addDays(day, from), clock),
  until: midnight(addDays(day, until), clock),
});

function starts(from: string, until: string, unit: Unit) {
  const days: string[] = [];
  for (let day = from; day < until; day = nextStep(day, unit)) days.push(day);
  return days;
}

function spanOf(days: string[], until: number, clock: Clock) {
  const steps = days.map((day) => midnight(day, clock));
  return { from: steps[0] ?? until, until, days, steps };
}

/** Include the current hour, even at midnight. The shop's hours need not start on a UTC hour. */
function afterHour(day: string, at: number, clock: Clock) {
  const hour = Number(toLocalInput(at, clock).slice(11, 13)) + 1;
  return (
    fromLocalInput(`${day}T${String(hour).padStart(2, "0")}:00`, clock) ??
    midnight(addDays(day, 1), clock)
  );
}

/**
 * The days that a report is about, and as many before them to compare with. A period that isn't over
 * goes until today, and is compared with the one before up to the same hour.
 */
export function timeOf({ time = usual, days: chosen }: TimeAddress, clock: Clock, at: number) {
  const today = dayOf(at, clock.timeZone);
  const [first, last] = chosen?.toSorted() ?? [];
  const [before, from, end] =
    first !== undefined && last !== undefined
      ? [addDays(first, -daysBetween(first, last) - 1), first, addDays(last, 1)]
      : daysOf(time, today);
  const isOver = end <= today;
  // Days to come have nothing to show, unless somebody chose only such.
  const until = isOver || from > today ? end : addDays(today, 1);
  const count = daysBetween(from, until);
  const unit = unitFor(count);
  // Compare calendar months across years. Otherwise match the day offsets, including a short first week.
  const byMonth = unit === "month" && !chosen && (time === "year" || time === "lastYear");
  const earlier = (day: string) =>
    byMonth ? before.slice(0, 4) + day.slice(4) : addDays(before, daysBetween(from, day));
  const priorLast = earlier(addDays(until, -1));
  const previousEnd =
    isOver || from > today || priorLast >= from
      ? midnight(from, clock)
      : afterHour(priorLast, at, clock);

  // Keep extra dates on either side out of the last shared bucket.
  const shared = byMonth ? count : Math.min(count, daysBetween(before, from));
  const split = addDays(from, shared);
  const days = starts(from, split, unit);
  const previous = days.map(earlier);
  days.push(...starts(split, until, unit));
  if (isOver && !byMonth) previous.push(...starts(addDays(before, shared), from, unit));
  return {
    unit,
    now: spanOf(days, midnight(until, clock), clock),
    before: spanOf(previous, previousEnd, clock),
    first: from,
    last: addDays(until, -1),
  };
}
export type ReportTime = ReturnType<typeof timeOf>;
