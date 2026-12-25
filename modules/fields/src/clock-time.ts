import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

/**
 * The moment when a clock in that time zone shows a time such as "2027-02-14T09:30", which is what
 * an input for it sends. Of a time that comes twice in autumn it is the first, and there is none for
 * one that the clocks skip in spring.
 */
export function momentOf(written: string, timeZone: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/u.test(written)) return undefined;
  const zoned = DateTime.makeZoned(`${written}Z`, {
    timeZone,
    adjustForTimeZone: true,
    disambiguation: "earlier",
  });
  if (Option.isNone(zoned)) return undefined;
  const moment = DateTime.toEpochMillis(zoned.value);
  return clockTimeOf(moment, timeZone) === written.slice(0, 16) ? moment : undefined;
}

/** What a clock in that time zone shows, to the minute, such as "2027-02-14T09:30". */
export const clockTimeOf = (moment: number, timeZone: string) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "short" })
    .format(moment)
    .replace(" ", "T");
