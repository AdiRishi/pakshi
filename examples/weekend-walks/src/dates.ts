import type { Locale } from "./locale";

export const timeZone = "Europe/London";
const region = { en: "en-GB", fr: "fr-FR" } satisfies Record<Locale, string>;

const clubDay = new Intl.DateTimeFormat("en-CA", {
  timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The date at the club, as YYYY-MM-DD. */
export function dayKey(date: Date) {
  return clubDay.format(date);
}

// Runtimes disagree on the comma after the weekday, which would break hydration.
export function formatDate(date: Date, locale: Locale) {
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(region[locale], { ...options, timeZone }).format(date);
  return `${format({ weekday: "long" })} ${format({ day: "numeric", month: "long", year: "numeric" })}`;
}

export function formatTime(date: Date, locale: Locale) {
  return new Intl.DateTimeFormat(region[locale], {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatDistance(kilometres: number, locale: Locale) {
  return new Intl.NumberFormat(region[locale], {
    style: "unit",
    unit: "kilometer",
    maximumFractionDigits: 1,
  }).format(kilometres);
}

function calendarDay(key: string) {
  return new Date(`${key}T00:00:00Z`);
}

export function formatDay(key: string, locale: Locale, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat(region[locale], { ...options, timeZone: "UTC" }).format(
    calendarDay(key),
  );
}

function keyOf(day: Date) {
  return day.toISOString().slice(0, 10);
}

/** Counts from Monday, which is 0. */
export function weekdayOf(key: string) {
  return (calendarDay(key).getUTCDay() + 6) % 7;
}

export function addDays(key: string, days: number) {
  const day = calendarDay(key);
  day.setUTCDate(day.getUTCDate() + days);
  return keyOf(day);
}

/** Moves to the same day of another month, or to its last day when it's shorter. */
export function addMonths(key: string, months: number) {
  const day = calendarDay(key);
  const date = day.getUTCDate();
  day.setUTCMonth(day.getUTCMonth() + months);
  if (day.getUTCDate() !== date) day.setUTCDate(0);
  return keyOf(day);
}

/** Weeks of a YYYY-MM month from Monday to Sunday, with null outside the month. */
export function weeksOf(month: string) {
  const first = calendarDay(`${month}-01`);
  const lead = weekdayOf(`${month}-01`);
  const length = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  return Array.from({ length: Math.ceil((lead + length) / 7) }, (_week, week) =>
    Array.from({ length: 7 }, (_day, weekday) => {
      const day = week * 7 + weekday - lead + 1;
      return day < 1 || day > length ? null : `${month}-${String(day).padStart(2, "0")}`;
    }),
  );
}

// 1 January 2024 was a Monday.
export const weekdays = Array.from({ length: 7 }, (_, index) => `2024-01-0${index + 1}`);
