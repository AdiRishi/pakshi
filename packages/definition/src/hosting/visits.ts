import { firstOfMonth } from "../time/calendar.ts";

// Two full comparison years plus the month containing the preceding coverage check.
export function keepVisitsFrom(today: string) {
  return firstOfMonth(today, -25);
}
