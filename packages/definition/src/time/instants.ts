/** Fixed durations in milliseconds, independent of the site's clock. */
export const minute = 60_000;
export const hour = 60 * minute;
export const day = 24 * hour;

// Temporal accepts leap seconds and precision that a Date or a stored millisecond would lose.
const instant =
  /^(?:\d{4}|[+-]\d{6})-\d{2}-\d{2}T\d{2}:\d{2}(?::[0-5]\d(?:\.\d{1,3}0{0,6})?)?(?:Z|[+-]\d{2}:\d{2})$/u;

/** An instant already checked at the boundary, such as a stored $date. */
export const epochMillis = (text: string) => Temporal.Instant.from(text).epochMilliseconds;

export function parseInstant(text: string) {
  if (!instant.test(text)) return undefined;
  try {
    return epochMillis(text);
  } catch {
    return undefined;
  }
}
