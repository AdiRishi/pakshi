/** The numbers of one kind of document of one registration in one year. */
export interface Series {
  /** As in "issuer-rj:invoice:2026-27". */
  readonly key: string;
  /** As in "RJ/26-27/". */
  readonly prefix: string;
  /** How many digits a number has at least. */
  readonly width: number;
  /** The number that the next document gets. It only goes up, by one. */
  readonly next: number;
}

export function numbered(series: Series) {
  return {
    series: { ...series, next: series.next + 1 } satisfies Series,
    number: `${series.prefix}${String(series.next).padStart(series.width, "0")}`,
  };
}

/**
 * The year that a number belongs to, for a business whose tax year starts in `startsIn` (1 to 12).
 * India's starts in April, so 3 March 2027 is in "2026-27".
 */
export function taxYear(day: string, startsIn: number): string {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  if (startsIn === 1) return String(year);
  const first = month >= startsIn ? year : year - 1;
  return `${first}-${String((first + 1) % 100).padStart(2, "0")}`;
}
