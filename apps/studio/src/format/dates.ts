import { dayOf, type Clock } from "./clock.ts";

const upper = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** A calendar day, which is the same everywhere. */
export function formatDay(day: string, locale: string, style: "short" | "long" = "short") {
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return day;
  const isThisYear = day.slice(0, 4) === String(new Date().getUTCFullYear());
  return date.toLocaleDateString(locale, {
    weekday: style === "long" ? "long" : "short",
    day: "numeric",
    month: style === "long" ? "long" : "short",
    ...(!isThisYear && { year: "numeric" }),
    timeZone: "UTC",
  });
}

export const formatTime = (time: number, { locale, timeZone }: Clock) =>
  new Date(time).toLocaleTimeString(locale, { timeStyle: "short", timeZone });

/** A time of day, which no time zone changes. */
export const formatTimeOfDay = (time: string, locale: string) =>
  formatTime(Date.parse(`1970-01-01T${time}Z`), { locale, timeZone: "UTC" });

/** How many days from now, on the site's clock. Yesterday is -1. */
export const daysAway = (time: number, { timeZone }: Clock) =>
  (Date.parse(dayOf(time, timeZone)) - Date.parse(dayOf(Date.now(), timeZone))) / 86_400_000;

/** "Today", "Tomorrow", or the day itself. */
export function nameDay(time: number, clock: Clock) {
  const away = daysAway(time, clock);
  return Math.abs(away) <= 1
    ? upper(new Intl.RelativeTimeFormat(clock.locale, { numeric: "auto" }).format(away, "day"))
    : formatDay(dayOf(time, clock.timeZone), clock.locale);
}

/** A moment in full, such as "Tomorrow at 18:00" in words that every language can order itself. */
export const formatMoment = (time: number, clock: Clock) =>
  `${nameDay(time, clock)}, ${formatTime(time, clock)}`;

/** The time for today, and the day for everything else. */
export const formatRecent = (time: number, clock: Clock) =>
  daysAway(time, clock) === 0 ? formatTime(time, clock) : nameDay(time, clock);
