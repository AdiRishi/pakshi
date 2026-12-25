import type { Day } from "../form/date-field.tsx";

const dayMs = 86_400_000;
const toTime = (day: Day) => Date.parse(`${day}T00:00:00Z`);
const toDay = (time: number): Day => new Date(time).toISOString().slice(0, 10);

export const addDays = (day: Day, count: number) => toDay(toTime(day) + count * dayMs);

export function addMonths(day: Day, count: number) {
  const date = new Date(toTime(day));
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + count);
  return toDay(date.getTime());
}

/** The week or the month as weeks that this day is in, for a week that starts on `firstDay`. */
export function daysAround(day: Day, span: "week" | "month", firstDay: number) {
  const startOfWeek = (of: Day) =>
    addDays(of, -((new Date(toTime(of)).getUTCDay() - firstDay + 7) % 7));
  if (span === "week") {
    const start = startOfWeek(day);
    return Array.from({ length: 7 }, (_, at) => addDays(start, at));
  }
  const first = `${day.slice(0, 7)}-01`;
  const start = startOfWeek(first);
  const weeks = Math.ceil((toTime(addMonths(day, 1)) - toTime(start)) / dayMs / 7);
  return Array.from({ length: weeks * 7 }, (_, at) => addDays(start, at));
}

/** 0 for Sunday, as the reader's country begins its week. */
export function firstDayOfWeek(language: string) {
  const locale = new Intl.Locale(language);
  // Firefox has only the older property.
  const info = "getWeekInfo" in locale ? locale.getWeekInfo() : undefined;
  return (info?.firstDay ?? 1) % 7;
}

/** The minutes since midnight of "2026-12-28T09:30". */
export const minutesOf = (moment: string) =>
  Number(moment.slice(11, 13)) * 60 + Number(moment.slice(14, 16));

export const momentOf = (day: Day, minutes: number) =>
  `${day}T${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
