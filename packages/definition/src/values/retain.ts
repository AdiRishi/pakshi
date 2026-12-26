const written = /^(\d+) (day|month|year)s?$/u;

/**
 * The moment before which a record is too old to keep, for a time such as "1 year" or "90 days".
 * `undefined` if it isn't written like that. Months and years are those of the calendar.
 */
export function keptSince(retain: string, now: number): number | undefined {
  const [, count, unit] = written.exec(retain) ?? [];
  const amount = Number(count);
  if (unit === undefined || amount < 1) return undefined;
  const since = new Date(now);
  if (unit === "day") since.setUTCDate(since.getUTCDate() - amount);
  else since.setUTCMonth(since.getUTCMonth() - amount * (unit === "year" ? 12 : 1));
  return since.getTime();
}
