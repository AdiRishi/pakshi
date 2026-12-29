import { day, hour } from "@repo/definition/values";

import { endOf, next, type Calendar, type Every } from "./periods.ts";

/** How long a plan goes on after an unpaid end. */
export const graceDays = 7;
const triesAfterDays = [1, 3, 5];
/** How long before the end the first link goes out. */
export const remindsBefore = 3 * day;
/**
 * How long ahead the buyer hears of a charge that they may have forgotten. `ofYear` is how many days the
 * law of their country wants for a year. For the end of a free or cheaper time, Visa asks for a week:
 * https://usa.visa.com/dam/VCOM/global/support-legal/documents/subscription-policy-vbn-visa-public.pdf
 */
export const noticeFor = (every: Every, ofYear: number) => (every === "year" ? ofYear : 7) * day;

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
  /** The buyer gets an email before the next charge. */
  readonly warns: boolean;
  /** How long before it. */
  readonly notice: number;
  /** Staff have to decide about its money first. */
  readonly isPaused: boolean;
  /** It opens nothing until then, because staff paused it. */
  readonly pausedUntil: number | null;
  /** The buyer has a week from then on to pay the running period, by the link in their email. */
  readonly owedSince: number | null;
  /** Another plan pays for the same thing from now on, so this one only runs out. */
  readonly isReplaced: boolean;
  /** `null` if it renews until somebody stops it. */
  readonly times: number | null;
  readonly timesPaid: number;
  /** When a plan starts that waits for older ones to end. `null` once it has started. */
  readonly startsAt: number | null;
}

export interface RenewalStep {
  readonly at: number;
  /** `go_on`: a pause is over. `start`: the older plans are over, and this one takes their place. */
  readonly what: "go_on" | "charge" | "warn" | "remind" | "end" | "start";
}

/** Whether nobody has to pay for it any more, because the last part of its price is paid. */
export const isPaidUp = ({ times, timesPaid }: Pick<RenewalState, "times" | "timesPaid">) =>
  times !== null && timesPaid >= times;

export const isLastPart = ({ times, timesPaid }: Pick<RenewalState, "times" | "timesPaid">) =>
  isPaidUp({ times, timesPaid: timesPaid + 1 });

/**
 * What happens next to a plan if nobody does anything. A time in the past means now. `null` if it
 * waits for staff: then it goes on, unless the buyer has stopped it.
 */
export function nextStep(state: RenewalState): RenewalStep | null {
  const { paidUntil, isReplaced, startsAt, isPaused, renews } = state;
  if (isReplaced) return { at: paidUntil, what: "end" };
  if (state.pausedUntil !== null) {
    const later = nextPayment(state);
    // The buyer hears of the charge in time, also if that is still in the pause.
    return later.what === "warn" && later.at < state.pausedUntil
      ? later
      : { at: state.pausedUntil, what: "go_on" };
  }
  if (isPaidUp(state)) return null;
  const step = isPaused && renews ? null : nextPayment(state);
  if (startsAt === null || (step !== null && step.at < startsAt)) return step;
  return { at: startsAt, what: "start" };
}

function nextPayment(state: RenewalState): RenewalStep {
  const { paidUntil, renews, takesHours, failedAt, failures, reminders, owedSince } = state;
  if (owedSince !== null)
    return { at: Math.max(owedSince, paidUntil) + graceDays * day, what: "end" };
  const end = { at: paidUntil + graceDays * day, what: "end" } as const;
  if (!renews) return { at: paidUntil, what: "end" };
  if (takesHours === null) {
    if (reminders === 0) return { at: paidUntil - remindsBefore, what: "remind" };
    return reminders === 1 ? { at: Math.max(paidUntil, failedAt ?? 0), what: "remind" } : end;
  }
  const chargesAt = paidUntil - takesHours * hour;
  if (failedAt === null)
    return state.warns
      ? { at: chargesAt - state.notice, what: "warn" }
      : { at: chargesAt, what: "charge" };
  const after = triesAfterDays[failures - 1];
  const again = after === undefined ? null : failedAt + after * day;
  return again === null || again >= end.at ? end : { at: again, what: "charge" };
}

/**
 * Whether a buyer can have forgotten the next charge: it is a year away, it starts a plan that waits, or
 * it is more than they paid now. In a period of a week, the receipt has only just said it.
 */
export const wantsWarning = (
  {
    every,
    paid,
    price,
    waits,
  }: {
    readonly every: Every;
    readonly paid: number;
    readonly price: number;
    readonly waits: boolean;
  },
  time: { readonly until: number; readonly now: number; readonly notice: number },
) => (every === "year" || waits || paid < price) && isFarAway(time);

/** Whether the next charge is so far away that there is time for an email before it. */
export const isFarAway = ({
  until,
  now,
  notice,
}: {
  readonly until: number;
  readonly now: number;
  readonly notice: number;
}) => until - now > notice + day;

type PaidTime = Pick<RenewalState, "paidUntil" | "pausedUntil"> & { readonly paidFrom: number };

/** Moves the paid time by as long as a pause lasts, so that it never includes a pause. */
export const withPause = ({ paidFrom, paidUntil }: PaidTime, pausedUntil: number, now: number) => {
  const lasts = pausedUntil - now;
  return { pausedUntil, paidFrom: paidFrom + lasts, paidUntil: paidUntil + lasts };
};

/**
 * The same plan if its pause were over now. The next period is counted from the end of the paid time.
 * After a pause that somebody took back at once, everything is as before.
 */
export const withoutPause = <
  Plan extends PaidTime & {
    readonly countedFrom: number;
    readonly periods: number;
    readonly every: Every;
  },
>(
  plan: Plan,
  { now, timeZone }: { readonly now: number; readonly timeZone: string },
) => {
  if (plan.pausedUntil === null) return plan;
  const early = Math.max(0, plan.pausedUntil - now);
  const paidUntil = plan.paidUntil - early;
  const before = endOf({ from: plan.countedFrom, periods: plan.periods }, plan.every, timeZone);
  const moved = paidUntil - before;
  if (moved < hour)
    return {
      ...plan,
      pausedUntil: null,
      paidFrom: plan.paidFrom - early - moved,
      paidUntil: before,
    };
  return {
    ...plan,
    pausedUntil: null,
    paidFrom: plan.paidFrom - early,
    paidUntil,
    countedFrom: paidUntil,
    periods: 0,
  };
};

/** Two emails for each period: one before it ends and one on the day, or one if that is over. */
export const afterReminder = (
  { paidUntil, reminders }: Pick<RenewalState, "paidUntil" | "reminders">,
  now: number,
) => (now >= paidUntil ? 2 : reminders + 1);

/**
 * Whether money that is on its way still pays for the next period of a plan that stops now. Some
 * banks are asked days ahead. Until the period begins the buyer has nothing from it, and their money
 * goes back when it arrives.
 */
export const hasBegun = ({ paidUntil }: Pick<RenewalState, "paidUntil">, now: number) =>
  now >= paidUntil;

/** Which time the next payment pays for. */
export function comingPeriod(
  {
    paidUntil,
    failures,
    calendar,
    every,
  }: Pick<RenewalState, "paidUntil" | "failures"> & {
    readonly calendar: Calendar;
    readonly every: Every;
  },
  { now, timeZone }: { readonly now: number; readonly timeZone: string },
) {
  // Pakshi didn't run for so long that they had nothing from it, so they don't pay for that time.
  const wasAway = failures === 0 && now > paidUntil + graceDays * day;
  const coming = wasAway ? { from: now, periods: 1 } : next(calendar);
  return {
    starts: wasAway ? now : paidUntil,
    until: endOf(coming, every, timeZone),
    calendar: coming,
  };
}
