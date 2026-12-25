const hour = 3_600_000;
const day = 24 * hour;

/** How long a plan goes on after an unpaid end. */
export const graceDays = 7;
const triesAfterDays = [1, 3, 5];
/** How long before the end the first link goes out. */
export const remindsBefore = 3 * day;

export interface RenewalState {
  readonly paidUntil: number;
  /** `false` after a cancellation. */
  readonly renews: boolean;
  /** `null` when the buyer has to pay each time themselves. */
  readonly takesHours: number | null;
  /** The first failure for the period that comes next. */
  readonly failedAt: number | null;
  readonly failures: number;
  /** Emails with a link that went out for the period that comes next. */
  readonly reminders: number;
}

export interface RenewalStep {
  readonly at: number;
  readonly what: "charge" | "remind" | "end";
}

/** What happens next to a plan if nobody does anything. A time in the past means now. */
export function nextStep(state: RenewalState): RenewalStep {
  const { paidUntil, renews, takesHours, failedAt, failures, reminders } = state;
  const end = { at: paidUntil + graceDays * day, what: "end" } as const;
  if (!renews) return { at: paidUntil, what: "end" };
  if (takesHours === null) {
    if (reminders === 0) return { at: paidUntil - remindsBefore, what: "remind" };
    return reminders === 1 ? { at: Math.max(paidUntil, failedAt ?? 0), what: "remind" } : end;
  }
  if (failedAt === null) return { at: paidUntil - takesHours * hour, what: "charge" };
  const after = triesAfterDays[failures - 1];
  const again = after === undefined ? null : failedAt + after * day;
  return again === null || again >= end.at ? end : { at: again, what: "charge" };
}

/** Two emails for each period: one before it ends and one on the day, or one if that is over. */
export const afterReminder = (
  { paidUntil, reminders }: Pick<RenewalState, "paidUntil" | "reminders">,
  now: number,
) => (now >= paidUntil ? 2 : reminders + 1);
