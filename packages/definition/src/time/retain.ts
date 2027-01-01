const written = /^(\d+) (day|month|year)s?$/u;
/** A hundred years of each. Beyond that, somebody mistyped. */
const longest = { day: 36_525, month: 1200, year: 100 };

/**
 * The first day that a collection still keeps, for a time such as "1 year" or "90 days" and for
 * today as a calendar there shows it. What was made before that day goes. A month or a year back is
 * the same day of that month, or its last one: a year before 29 February is 28 February.
 * `undefined` if the time isn't written like that, or is longer than 100 years.
 */
export function firstDayKept(retain: string, today: string): string | undefined {
  const [, count, unit] = written.exec(retain) ?? [];
  const amount = Number(count);
  if (unit !== "day" && unit !== "month" && unit !== "year") return undefined;
  if (amount < 1 || amount > longest[unit]) return undefined;
  const date = Temporal.PlainDate.from(today);
  const period =
    unit === "day" ? { days: amount } : unit === "month" ? { months: amount } : { years: amount };
  return date.subtract(period).toString();
}
