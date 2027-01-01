import { zoned } from "@repo/definition/time";
interface Range {
  readonly first: number;
  readonly last: number;
  readonly timeZone: string;
}

const nanoseconds = 1_000_000;
/** Two in a year, for longer than anybody plans. Keep the generated SQL bounded. */
const mostChanges = 400;

/**
 * SQL for a moment moved by the offset of a time zone, so that its date is the one there. `value` is a
 * moment in milliseconds as SQL, and none is outside of the range.
 */
export function offsetIn(value: string, { first, last, timeZone }: Range) {
  let at: Temporal.ZonedDateTime | null = zoned(first, timeZone);
  let offset = at.offsetNanoseconds / nanoseconds;
  const before: string[] = [];
  for (;;) {
    at = at.getTimeZoneTransition("next");
    if (!at || at.epochMilliseconds > last) break;
    if (before.length === mostChanges) return undefined;
    before.push(`WHEN ${value} < ${at.epochMilliseconds} THEN ${offset}`);
    offset = at.offsetNanoseconds / nanoseconds;
  }
  return `(${value} + ${before.length ? `CASE ${before.join(" ")} ELSE ${offset} END` : offset})`;
}
