import { weekdays } from "./rules";

const shown = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

/** "2027-01-05" as "Tue 5 Jan". A day has no time zone, so server and browser agree. */
export const showDay = (day: string) => shown.format(new Date(day));

const printed = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });

/** "2028-05-31" as "31 May 2028", to compare with what is printed on the food. */
export const showUseBy = (day: string) => printed.format(new Date(day));

export const weekdayOf = (day: string) =>
  weekdays[Temporal.PlainDate.from(day).dayOfWeek - 1] ?? weekdays[0];

export const halfYearBefore = (day: string) =>
  Temporal.PlainDate.from(day).subtract({ months: 6 }).toString();

/** The quarter that a day is in. `until` is the first day of the next one. */
export function quarterOf(day: string) {
  const { year, month } = Temporal.PlainDate.from(day);
  const number = Math.ceil(month / 3);
  const from = Temporal.PlainDate.from({ year, month: number * 3 - 2, day: 1 });
  return {
    name: `${year} Q${number}`,
    from: from.toString(),
    until: from.add({ months: 3 }).toString(),
    lastDayBefore: from.subtract({ days: 1 }).toString(),
  };
}
