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

const zoned = (timeZone: string) =>
  Temporal.Instant.fromEpochMilliseconds(now().getTime()).toZonedDateTimeISO(timeZone);

/** A date such as "2027-02-14", as the calendar in that time zone says now. */
export const today = (timeZone: string, { days }: { readonly days: number } = { days: 0 }) =>
  zoned(timeZone).toPlainDate().add({ days }).toString();

/** When a day begins in that time zone. */
export const startOf = (timeZone: string, day: string) =>
  new Date(Temporal.PlainDate.from(day).toZonedDateTime(timeZone).epochMilliseconds);

/** The moment when a clock in that time zone shows this time. */
export function at(timeZone: string, day: string, time: string) {
  const shown = readClock(day, time);
  // The first of two, and for a time that is skipped, one that a clock shows differently.
  const moment = shown.toZonedDateTime(timeZone, { disambiguation: "earlier" });
  if (!moment.toPlainDateTime().equals(shown))
    throw invalid(`The clocks skip ${time} on ${day}. Choose another time.`);
  return new Date(moment.epochMilliseconds);
}

function readClock(day: string, time: string) {
  try {
    return Temporal.PlainDate.from(day).toPlainDateTime(Temporal.PlainTime.from(time));
  } catch {
    throw invalid(`"${day}" and "${time}" aren't a day and a time.`);
  }
}

const invalid = (message: string) =>
  new RefusalError({
    code: "invalid",
    message,
    fix: 'Pass a day and a time, as in site.at("2027-06-01", "09:00").',
  });
