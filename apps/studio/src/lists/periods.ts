import { firstOfMonth, addDays } from "@repo/definition/time";
import type { OpenDays } from "@repo/ui";

const quarterOf = (today: string) => firstOfMonth(today, -((Number(today.slice(5, 7)) - 1) % 3));

/**
 * Days that people ask for often. An address and a saved list have the name, so that they mean the
 * same tomorrow.
 */
const periods = {
  fromToday: (today) => [today, null],
  beforeToday: (today) => [null, addDays(today, -1)],
  today: (today) => [today, today],
  nextWeek: (today) => [today, addDays(today, 6)],
  lastWeek: (today) => [addDays(today, -6), today],
  lastMonth: (today) => [firstOfMonth(today, -1), addDays(firstOfMonth(today, 0), -1)],
  lastQuarter: (today) => [firstOfMonth(quarterOf(today), -3), addDays(quarterOf(today), -1)],
  thisYear: (today) => [`${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`],
} as const satisfies Record<string, (today: string) => OpenDays>;
export type Period = keyof typeof periods;

export const isPeriod = (name: string): name is Period => Object.hasOwn(periods, name);
export const daysOf = (period: Period, today: string): OpenDays => periods[period](today);

/** For what already happened, such as when somebody added it. */
export const pastPeriods = ["today", "lastWeek", "lastMonth", "lastQuarter", "thisYear"] as const;
export const anyPeriods = [
  "fromToday",
  "beforeToday",
  "today",
  "nextWeek",
  "lastMonth",
  "lastQuarter",
  "thisYear",
] as const;
