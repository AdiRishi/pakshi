import { dayOf, type Clock } from "@repo/definition/values";

import { addDays, fromLocalInput } from "../../format/clock.ts";

export const times = ["today", "yesterday", "week", "lastWeek", "month", "lastMonth"] as const;
export type Time = (typeof times)[number];

const firstOfMonth = (day: string, months = 0) => {
  const date = new Date(`${day.slice(0, 7)}-01`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
};
const mondayOf = (day: string) => addDays(day, -((new Date(day).getUTCDay() + 6) % 7));

/** The first day of a time, and the first one after it. The same time before that is for comparing. */
function daysOf(time: Time, today: string) {
  const week = mondayOf(today);
  const month = firstOfMonth(today);
  switch (time) {
    case "today":
      return { before: addDays(today, -1), from: today, until: addDays(today, 1) };
    case "yesterday":
      return { before: addDays(today, -2), from: addDays(today, -1), until: today };
    case "week":
      return { before: addDays(week, -7), from: week, until: addDays(week, 7) };
    case "lastWeek":
      return { before: addDays(week, -14), from: addDays(week, -7), until: week };
    case "month":
      return { before: firstOfMonth(today, -1), from: month, until: firstOfMonth(today, 1) };
    case "lastMonth":
      return { before: firstOfMonth(today, -2), from: firstOfMonth(today, -1), until: month };
  }
}

const midnight = (day: string, clock: Clock) =>
  fromLocalInput(`${day}T00:00`, clock) ?? Date.parse(day);

/** Days counted from one of them, such as -1 and 0 for the day before it. */
export const daysFrom = (day: string, from: number, until: number, clock: Clock) => ({
  from: midnight(addDays(day, from), clock),
  until: midnight(addDays(day, until), clock),
});

/** Some days on the site's clock, in milliseconds since 1970, with the same time before them. */
export function periodOf(time: Time, clock: Clock) {
  const { before, from, until } = daysOf(time, dayOf(Date.now(), clock.timeZone));
  return {
    now: { from: midnight(from, clock), until: midnight(until, clock) },
    before: { from: midnight(before, clock), until: midnight(from, clock) },
    days: { first: from, last: addDays(until, -1) },
  };
}
