export const CHENNAI = "Asia/Kolkata";

export const weekdays = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export const weekdayOf = (day: string) => weekdays[Temporal.PlainDate.from(day).dayOfWeek % 7];

const HOUR = 60 * 60 * 1000;

export const hoursAfter = (at: Date, hours: number) => new Date(at.getTime() + hours * HOUR);

const inZone = (at: Date, timeZone: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { ...options, timeZone }).format(at);

export const dayIn = (timeZone: string, at: Date) =>
  inZone(at, timeZone, { weekday: "long", day: "numeric", month: "long" });

export const timeIn = (timeZone: string, at: Date) =>
  inZone(at, timeZone, { hour: "2-digit", minute: "2-digit" });

/** Such as "25 December 2027". */
export const dateInChennai = (at: Date) =>
  inZone(at, CHENNAI, { day: "numeric", month: "long", year: "numeric" });

/** Such as "Toronto time" or "India time". */
export const zoneName = (timeZone: string, at: Date) =>
  new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName: "shortGeneric" })
    .formatToParts(at)
    .find(({ type }) => type === "timeZoneName")
    ?.value.replace("Time", "time") ?? timeZone;

export const momentIn = (timeZone: string, at: Date) =>
  `${inZone(at, timeZone, { dateStyle: "full" })} at ${timeIn(timeZone, at)}, ${zoneName(timeZone, at)}`;

/** The month in Chennai, as "2027-01". */
export const monthOf = (at: Date) =>
  at.toTemporalInstant().toZonedDateTimeISO(CHENNAI).toPlainDate().toPlainYearMonth().toString();

export function isTimeZone(name: string) {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}
