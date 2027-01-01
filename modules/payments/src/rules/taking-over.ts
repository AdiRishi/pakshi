import { exact, moneyOf, proportion, sumOfMoney } from "@repo/definition/numbers/server";

import { covers, sharesCollection, type Opens } from "./opens.ts";
import { endOf, isLonger, lengthOf, type Calendar, type Every } from "./periods.ts";

export interface RecordName {
  readonly collection: string;
  readonly id: string;
}
export const isSameRecord = (one: RecordName | null, other: RecordName | null) =>
  one?.collection === other?.collection && one?.id === other?.id;

/** Somebody who pays, by their account or else by the email that they typed. */
export interface Buyer {
  readonly accountId: string | null;
  readonly email: string | null;
}

/** What somebody agrees to pay for, again and again. */
export interface Plan {
  readonly opens: Opens | null;
  /** The record that it pays for. */
  readonly record: RecordName | null;
  /** The name of what is paid in parts for that record. A membership has none. */
  readonly once: string | null;
  readonly amount: number;
  readonly currency: string;
  readonly every: Every;
  /** After so many payments it is theirs. */
  readonly times: number | null;
  readonly buyer: Buyer;
}
export interface NewPlan extends Plan {
  /** The record is a new one, so `record` is `null`. */
  readonly creates: boolean;
  /** What the first period costs somebody who has no plan that this one takes over from. */
  readonly first: number | null;
}

/** A plan that somebody has already. */
export interface RunningPlan extends Plan {
  /** The subscription whose time runs now. */
  readonly id: string;
  /**
   * The subscription that renews it. That is another one while a plan waits for older ones to end, and
   * then several of these have the same.
   */
  readonly renewsAs: string;
  readonly renews: boolean;
  readonly lastPaymentFailed: boolean;
  /**
   * The time that is paid. While a plan waits for an older one to end, this is the time of the older
   * one, and what that one opens.
   */
  readonly paid: {
    readonly opens: Opens | null;
    readonly every: Every;
    readonly calendar: Calendar;
    readonly from: number;
    readonly until: number;
    /** What was paid for it and hasn't gone back, with credit. */
    readonly worth: number;
    /** The bank hasn't sent the last payment yet. The time is as if it had. */
    readonly onItsWay: boolean;
    /** Who paid for it, and in which money. */
    readonly buyer: Buyer;
    readonly currency: string;
  };
}

/** An older plan that stops because of the new one. */
export interface Stop {
  readonly id: string;
  readonly renewsAs: string;
  readonly at: number;
  /** What its unused time is worth, taken off the first charge of the new plan. */
  readonly credit: number;
}

export interface Beginning {
  /** When the first period starts. Nothing is charged before that. */
  readonly starts: number;
  /** It starts when an older plan ends, and not now. */
  readonly waits: boolean;
  /** The first charge. */
  readonly due: number;
  readonly credit: number;
  readonly until: number;
  readonly calendar: Calendar;
  readonly stops: readonly Stop[];
  /** Plans that open something in the same collection. The buyer says whether to stop them. */
  readonly beside: readonly string[];
  /** Several plans open all of it already, so the buyer has to agree that they stop. */
  readonly asksToStop: boolean;
}

export type Decision =
  /** They have the same plan, and it renews. */
  | { readonly kind: "same"; readonly plan: string }
  /** They own what it opens. The plans in `stops` renew for nothing, and the buyer can stop them. */
  | { readonly kind: "owned"; readonly stops: readonly string[] }
  | ({ readonly kind: "begins" } & Beginning);

const isGift = ({ opens, record }: Pick<Plan, "opens" | "record">, creates = false) =>
  !creates && record === null && opens === null;

/**
 * Whether two buyers are one. An email alone doesn't prove whose account it is, so it never counts
 * against an account.
 */
export const isSameBuyer = (one: Buyer, other: Buyer) =>
  one.accountId !== null || other.accountId !== null
    ? one.accountId === other.accountId ||
      (other.accountId === null && one.email !== null && isSameEmail(one.email, other.email))
    : one.email !== null && isSameEmail(one.email, other.email);
const isSameEmail = (one: string, other: string | null) =>
  one.toLowerCase() === other?.toLowerCase();

/** One plan at a time for the same thing. */
function takesOver(plan: NewPlan, old: RunningPlan) {
  if (isGift(old) || isGift(plan, plan.creates)) return false;
  if (old.record) return isSameRecord(plan.record, old.record) && plan.once === old.once;
  // A price in parts buys something for good, so it goes on beside whatever they subscribe to.
  if (plan.times !== null || old.times !== null) return false;
  if (!isSameBuyer(plan.buyer, old.buyer)) return false;
  const coversOld = covers(plan.opens, old.opens) || covers(plan.opens, old.paid.opens);
  const hasRecord = plan.creates || plan.record !== null;
  return coversOld || (!hasRecord && (covers(old.opens, plan.opens) || oldCovers(old, plan)));
}
const oldCovers = (old: RunningPlan, plan: NewPlan) => covers(old.paid.opens, plan.opens);

const isSamePlan = (plan: NewPlan, old: RunningPlan) =>
  !plan.creates &&
  !isGift(plan) &&
  isSameBuyer(plan.buyer, old.buyer) &&
  isSameRecord(plan.record, old.record) &&
  plan.once === old.once &&
  covers(plan.opens, old.opens) &&
  covers(old.opens, plan.opens) &&
  plan.amount === old.amount &&
  plan.currency === old.currency &&
  plan.every === old.every &&
  plan.times === old.times &&
  old.renews &&
  !old.lastPaymentFailed;

interface Moment {
  readonly now: number;
  readonly timeZone: string;
  /** What this buyer may open for good, without any plan. */
  readonly owns: Opens;
  /** Less than this can't be charged in this currency. */
  readonly least: number;
}

/** What happens to the older plans when somebody takes a new one, and what they pay when. */
export function decide(plan: NewPlan, olds: readonly RunningPlan[], moment: Moment): Decision {
  const { now, owns } = moment;
  const takenNames = new Set(
    olds.filter((old) => takesOver(plan, old)).map(({ renewsAs }) => renewsAs),
  );
  const taken = olds.filter(({ renewsAs }) => takenNames.has(renewsAs));
  const onlyOpens = !plan.creates && plan.record === null && plan.opens !== null;
  if (onlyOpens && covers(owns, plan.opens))
    return { kind: "owned", stops: namesIn(taken.filter(({ renews }) => renews)) };
  const same = olds.find((old) => isSamePlan(plan, old));
  if (same) return { kind: "same", plan: same.renewsAs };

  const hasTime = ({ paid }: RunningPlan) => paid.until > now;
  const canCredit = (old: RunningPlan) =>
    isSameBuyer(plan.buyer, old.paid.buyer) &&
    old.paid.currency === plan.currency &&
    !old.paid.onItsWay;
  const covering = taken.filter((old) => hasTime(old) && oldCovers(old, plan));
  const getsLonger = covering.some(
    ({ paid }) => covers(plan.opens, paid.opens) && isLonger(plan.every, paid.every),
  );
  const startsNow = plan.creates || !covering.length || getsLonger;
  const waitsFor = plan.creates
    ? []
    : taken.filter(
        (old) => hasTime(old) && (!canCredit(old) || (!startsNow && covering.includes(old))),
      );
  const starts = Math.max(now, ...waitsFor.map(({ paid }) => paid.until));
  const credited = taken.filter((old) => old.paid.until > starts && canCredit(old));
  return {
    kind: "begins",
    starts,
    waits: waitsFor.length > 0,
    ...firstPeriod(
      // Stopping a plan and starting it again would otherwise bring the first price each time.
      taken.length ? plan : { ...plan, amount: plan.first ?? plan.amount },
      credited,
      starts,
      moment,
    ),
    stops: taken.map((old) =>
      credited.includes(old)
        ? { ...namesOf(old), at: starts, credit: unusedOf(old, starts) }
        : { ...namesOf(old), at: Math.max(now, old.paid.until), credit: 0 },
    ),
    beside: namesIn(
      olds.filter(
        (old) =>
          !taken.includes(old) &&
          old.times === null &&
          old.renews &&
          old.record === null &&
          plan.record === null &&
          !plan.creates &&
          (sharesCollection(plan.opens, old.opens) || sharesCollection(plan.opens, old.paid.opens)),
      ),
    ),
    asksToStop: onlyOpens && takenNames.size > 1 && taken.every((old) => oldCovers(old, plan)),
  };
}

const namesOf = ({ id, renewsAs }: RunningPlan) => ({ id, renewsAs });
const namesIn = (plans: readonly RunningPlan[]) => [
  ...new Set(plans.map(({ renewsAs }) => renewsAs)),
];

/** What a part of a time costs, rounded down. A price times milliseconds is too large for a number. */
const shareOf = (amount: number, part: number, whole: number) =>
  whole > 0 ? proportion(amount, part, whole, "down") : 0;

/** What the time after a moment is worth. */
const unusedOf = ({ paid: { from, until, worth } }: RunningPlan, at: number) =>
  shareOf(worth, Math.max(0, until - at), until - from);

function firstPeriod(
  plan: Plan,
  credited: readonly RunningPlan[],
  starts: number,
  { timeZone, least }: Moment,
) {
  const credit = sumOfMoney(
    plan.currency,
    credited.map((old) => moneyOf(unusedOf(old, starts), old.paid.currency)),
  ).units;
  const whole: Calendar = { from: starts, periods: 1 };
  const price = (amount: number) => (amount < least ? 0 : amount);

  const [old] = credited;
  // The renewal date stays, so only the rest of the period has a price.
  if (old && credited.length === 1 && old.paid.every === plan.every) {
    const { until, calendar } = old.paid;
    const rest = shareOf(plan.amount, until - starts, lengthOf(calendar, plan.every, timeZone));
    if (rest >= credit)
      return { due: price(exact(rest).minus(credit).units), credit, until, calendar };
  } else if (plan.amount >= credit) {
    const until = endOf(whole, plan.every, timeZone);
    return { due: price(exact(plan.amount).minus(credit).units), credit, until, calendar: whole };
  }
  const time = proportion(lengthOf(whole, plan.every, timeZone), credit, plan.amount, "down");
  const until = starts + time;
  return { due: 0, credit, until, calendar: { from: until, periods: 0 } };
}
