export type Every = "month" | "year";

/** Times are milliseconds since 1970, as in the database. */
export interface Calendar {
  /** Every end is counted from here, so that the 31st comes back after a short month. */
  readonly from: number;
  /** How many periods of it are paid. */
  readonly periods: number;
}

/** The end of the last of these periods, at the same time of day on the site's clocks. */
export function endOf({ from, periods }: Calendar, every: Every, timeZone: string) {
  const start = Temporal.Instant.fromEpochMilliseconds(from).toZonedDateTimeISO(timeZone);
  return start.add(every === "month" ? { months: periods } : { years: periods }).epochMilliseconds;
}

/** How long the last of these periods is when all of it is paid. */
export const lengthOf = (calendar: Calendar, every: Every, timeZone: string) =>
  endOf(calendar, every, timeZone) -
  endOf({ ...calendar, periods: calendar.periods - 1 }, every, timeZone);

export const next = ({ from, periods }: Calendar): Calendar => ({ from, periods: periods + 1 });
