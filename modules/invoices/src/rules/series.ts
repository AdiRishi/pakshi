/**
 * The year that a number belongs to, for a business whose tax year starts in `startsIn` (1 to 12).
 * India's starts in April, so 3 March 2027 is in "26-27".
 */
function taxYear(day: string, startsIn: number): string {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  if (startsIn === 1) return String(year);
  const first = month >= startsIn ? year : year - 1;
  return [first, first + 1].map((one) => String(one % 100).padStart(2, "0")).join("-");
}

/** The first and the last day of the tax year that a day is in. */
export function daysOfTaxYear(day: string, startsIn: number): readonly [string, string] {
  const year = Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < startsIn ? 1 : 0);
  const first = new Date(Date.UTC(year, startsIn - 1, 1));
  const last = new Date(Date.UTC(year + 1, startsIn - 1, 0));
  return [first.toISOString().slice(0, 10), last.toISOString().slice(0, 10)];
}

/** What stands before the number: "RJ/26-27/I" for "RJ/{year}/I". */
export const prefixOf = (format: string, day: string, yearStarts: number) =>
  format.replaceAll("{year}", taxYear(day, yearStarts));

/** `width` is how many digits a number has at least. */
export const numberOf = (prefix: string, count: number, width: number) =>
  prefix + String(count).padStart(width, "0");
