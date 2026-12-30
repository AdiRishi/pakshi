/** From the shortest to the longest. */
export const periods = ["week", "month", "quarter", "year"] as const;
export type Every = (typeof periods)[number];

const lasts = {
  week: (count) => ({ weeks: count }),
  month: (count) => ({ months: count }),
  quarter: (count) => ({ months: 3 * count }),
  year: (count) => ({ years: count }),
} satisfies { readonly [Name in Every]: (count: number) => Temporal.DurationLike };

export const isLonger = (one: Every, other: Every) => periods.indexOf(one) > periods.indexOf(other);

interface Period {
  readonly from: number;
  readonly until: number;
}

/** Some providers record invoice boundaries in whole seconds. */
export function samePeriod(one: Period, other: Period) {
  const second = (ms: number) => Math.floor(ms / 1000);
  return second(one.from) === second(other.from) && second(one.until) === second(other.until);
}

/** Times are milliseconds since 1970, as in the database. */
export interface Calendar {
  /** Every end is counted from here, so that the 31st comes back after a short month. */
  readonly from: number;
  /** How many periods of it are paid. */
  readonly periods: number;
}

/** The end of the last of these periods, at the same time of day on the site's clocks. */
export function endOf({ from, periods: count }: Calendar, every: Every, timeZone: string) {
  const start = Temporal.Instant.fromEpochMilliseconds(from).toZonedDateTimeISO(timeZone);
  return start.add(lasts[every](count)).epochMilliseconds;
}

/** How long the last of these periods is when all of it is paid. */
export const lengthOf = (calendar: Calendar, every: Every, timeZone: string) =>
  endOf(calendar, every, timeZone) -
  endOf({ ...calendar, periods: calendar.periods - 1 }, every, timeZone);

export const next = ({ from, periods }: Calendar): Calendar => ({ from, periods: periods + 1 });
