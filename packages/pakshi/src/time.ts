import {
  dayRange,
  isDay,
  addDays,
  dayOf,
  startOfDay,
  readLocal,
  resolveLocal,
} from "@repo/definition/time";

import { RefusalError } from "./refusal.ts";

let ahead = 0;
/** For `pakshi/testing`, which moves the time of the site and of the Runtime together. */
export const moveClock = (milliseconds: number) => {
  ahead = milliseconds;
};

const readings = new WeakMap<Date, number>();

/** The time that a site sees. */
export function now() {
  const date = new Date(Date.now() + ahead);
  readings.set(date, date.getTime());
  return date;
}

export const isNow = (date: Date) => readings.get(date) === date.getTime();

/** A date such as "2027-02-14", as the calendar in that time zone says now. */
export const today = (timeZone: string, { days }: { readonly days: number } = { days: 0 }) =>
  addDays(dayOf(now().getTime(), timeZone), days);

/** When a day begins in that time zone. */
export const startOf = (timeZone: string, day: string) => new Date(startOfDay(day, timeZone));

export function onDay(timeZone: string, day = today(timeZone)) {
  if (!isDay(day)) throw invalid(`"${day}" isn't a calendar day.`, 'site.dayRange("2027-06-01")');
  const { from, until } = dayRange(day, timeZone);
  return { gte: new Date(from), lt: new Date(until) };
}

/** The moment when a clock in that time zone shows this time. */
export function at(timeZone: string, day: string, time: string) {
  const example = 'site.at("2027-06-01", "09:00")';
  const shown = readLocal(`${day}T${time}`);
  if (!shown) throw invalid(`"${day}" and "${time}" aren't a day and a time.`, example);
  const moment = resolveLocal(shown, timeZone);
  if (moment === undefined)
    throw invalid(`The clocks skip ${time} on ${day}. Choose another time.`, example);
  return new Date(moment);
}

const invalid = (message: string, example: string) =>
  new RefusalError({
    code: "invalid",
    message,
    fix: `Write it as in ${example}.`,
  });
