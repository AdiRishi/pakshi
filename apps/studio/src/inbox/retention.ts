import type { RetentionDays } from "@pakshi/staff";

export const periods = [
  { name: "month", days: 30 },
  { name: "quarter", days: 90 },
  { name: "year", days: 365 },
  { name: "forever", days: null },
] as const satisfies readonly { name: string; days: RetentionDays }[];

/** A shorter period makes requests that are already stored eligible for deletion. */
export function shortens(current: RetentionDays, next: RetentionDays) {
  return (next ?? Infinity) < (current ?? Infinity);
}
