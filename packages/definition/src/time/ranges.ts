import { addDays } from "./calendar.ts";

/** First instant of the day, even when a clock change skips midnight. */
export const startOfDay = (day: string, timeZone: string) =>
  Temporal.PlainDate.from(day).toZonedDateTime(timeZone).epochMilliseconds;

/** Includes the first and last calendar day. The instant at until is outside the range. */
export const dayRange = (first: string, timeZone: string, last = first) => ({
  from: startOfDay(first, timeZone),
  until: startOfDay(addDays(last, 1), timeZone),
});
