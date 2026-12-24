import { use } from "react";

import { useLocale } from "./i18n/index.ts";
import { SessionProvider } from "./session.ts";

/** How this reader sees a moment. Without a zone, it is the one of their browser. */
export interface Clock {
  readonly locale: string;
  readonly timeZone: string | undefined;
}

export function useClock(): Clock {
  return { locale: useLocale(), timeZone: use(SessionProvider)?.timeZone };
}

/** What a clock there shows, as "2026-12-24T09:30:00". */
export function wallTime(time: number, timeZone: string | undefined) {
  const options = { dateStyle: "short", timeStyle: "medium", timeZone } as const;
  // Swedish writes a date the ISO way.
  return new Date(time).toLocaleString("sv-SE", options).replace(" ", "T");
}

/**
 * The moment when a clock there shows this. If the clocks skip it, they have moved on by as much.
 * If they show it twice, it is the first time.
 */
export function momentAt(wall: string, timeZone: string | undefined) {
  const wanted = Date.parse(wall + "Z");
  const read = (time: number) => Date.parse(wallTime(time, timeZone) + "Z");
  // The clocks may change that day, so try the offsets of the day before and the day after.
  const using = (time: number) => wanted - (read(time) - time);
  const [before, after] = [using(wanted - 86_400_000), using(wanted + 86_400_000)];
  return read(before) !== wanted && read(after) === wanted ? after : before;
}

export const dayOf = (time: number, timeZone: string | undefined) =>
  wallTime(time, timeZone).slice(0, 10);

export const startOfDay = (day: string, timeZone: string | undefined) =>
  momentAt(day + "T00:00:00", timeZone);

export function addDays(day: string, days: number) {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Whether both clocks show the same at all of these moments, whatever the zones are called. */
export const sameClock = (
  times: readonly number[],
  one: string | undefined,
  other: string | undefined,
) => times.every((time) => wallTime(time, one) === wallTime(time, other));
