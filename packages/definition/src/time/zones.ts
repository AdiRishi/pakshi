import { parseInstant } from "./instants.ts";

export const zoned = (time: number, timeZone: string) =>
  Temporal.Instant.fromEpochMilliseconds(time).toZonedDateTimeISO(timeZone);

export function isTimeZone(timeZone: string) {
  // Cron needs both hours and minutes in a fixed offset.
  if (/^[+-]/u.test(timeZone) && !/^[+-]\d{2}:\d{2}$/u.test(timeZone)) return false;
  try {
    zoned(0, timeZone);
    new Intl.DateTimeFormat("en", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export const dayOf = (time: number, timeZone: string) =>
  zoned(time, timeZone).toPlainDate().toString();

export const clockTimeOf = (time: number, timeZone: string) =>
  zoned(time, timeZone).toPlainDateTime().toString({ smallestUnit: "minute" });

export function readLocal(text: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::[0-5]\d(?:\.\d{1,3})?)?$/u.test(text)) return undefined;
  try {
    return Temporal.PlainDateTime.from(text);
  } catch {
    return undefined;
  }
}

/** A time entered by hand must exist. Choose the first occurrence unless specified. */
export function resolveLocal(
  local: Temporal.PlainDateTime,
  timeZone: string,
  disambiguation: "earlier" | "later" = "earlier",
) {
  const at = local.toZonedDateTime(timeZone, { disambiguation });
  return at.toPlainDateTime().equals(local) ? at.epochMilliseconds : undefined;
}

/** A written offset identifies the moment. Without one, read the time on the site's clock. */
export function momentOf(text: string, timeZone: string) {
  const local = readLocal(text);
  return local ? resolveLocal(local, timeZone) : parseInstant(text);
}
