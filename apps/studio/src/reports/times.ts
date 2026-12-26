import { dayOf, type Clock } from "@repo/definition/values";
import * as z from "zod/mini";

import { addDays, fromLocalInput } from "../format/clock.ts";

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

function spanOf(from: string, until: string, unit: Unit, clock: Clock) {
  const days: string[] = [];
  for (let day = from; day < until; day = nextStep(day, unit)) days.push(day);
  return {
    /** When it begins and ends on the site's clock, in milliseconds since 1970. */
    from: midnight(from, clock),
    until: midnight(until, clock),
    /** The first day of each point of a chart, and when it begins. */
    days,
    steps: days.map((day) => midnight(day, clock)),
  };
}

const hour = 3_600_000;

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
  const sameBefore = addDays(before, count);
  const unit = unitFor(count);
  const now = spanOf(from, until, unit, clock);
  const then = spanOf(before, isOver || sameBefore > from ? from : sameBefore, unit, clock);
  // The next full hour, so that a report asks anew once an hour and not all the time.
  const toCome = Math.max(0, now.until - Math.ceil(at / hour) * hour);
  return {
    unit,
    now,
    before: isOver || from > today ? then : { ...then, until: then.until - toCome },
    first: from,
    last: addDays(until, -1),
  };
}
export type ReportTime = ReturnType<typeof timeOf>;
