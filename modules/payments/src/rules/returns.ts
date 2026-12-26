import { take, totalOf, type Holding } from "./money.ts";
import { isSameRecord, type RecordName } from "./taking-over.ts";

/** A payment whose money has arrived, with what is left of it. */
export interface ArrivedPayment {
  readonly id: string;
  readonly paidAt: number;
  readonly currency: string;
  /** What it has now, the newest money first. */
  readonly holdings: readonly Holding[];
  /** The records that it created and that are still there. */
  readonly created: readonly RecordName[];
  readonly for: RecordName | null;
  readonly subscription: string | null;
}

/** A subscription that isn't over. */
export interface PaidSubscription {
  readonly id: string;
  readonly record: RecordName | null;
  /** A subscription created the record, so it goes when nobody pays for it any more. */
  readonly madeRecord: boolean;
  /**
   * The payments for the time that runs now. One, unless it waits for several older ones to end.
   * They count as its own until its first charge.
   */
  readonly lastPayments: readonly string[];
}

export interface ReturnRequest {
  readonly target: { readonly payment: string } | { readonly record: RecordName };
  /** `null` is everything. */
  readonly amount: number | null;
  readonly currency: string | null;
  /** Whether they keep what they paid for. */
  readonly keep: boolean;
  /** Counts everything that could go back, also what a rule would refuse to give back by itself. */
  readonly anyway: boolean;
}

export interface ReturnFacts {
  /** The records that would go, with those that go with them. */
  readonly goes: readonly RecordName[];
  /** All payments that arrived for these records or created them, and the one that was asked for. */
  readonly payments: readonly ArrivedPayment[];
  readonly subscriptions: readonly PaidSubscription[];
}

/** Money that leaves one payment and goes back to one card. */
export interface ReturnPart extends Holding {
  /** The payment that had it. */
  readonly payment: string;
}

export interface ReturnPlan {
  readonly parts: readonly ReturnPart[];
  readonly removes: readonly RecordName[];
  /** Payments for something that is over now. */
  readonly cancels: readonly string[];
  /** Those of them that bought it themselves, so their access ends. */
  readonly closes: readonly string[];
  /** Subscriptions that are over at once. */
  readonly ends: readonly string[];
}

export type ReturnRefusal = "currency" | "too_much" | "bought_together" | "takes_others";

const isIn = (records: readonly RecordName[]) => (record: RecordName) =>
  records.some((one) => isSameRecord(one, record));

/** What goes back to whom, and what is over then. */
export function planReturn(
  request: ReturnRequest,
  facts: ReturnFacts,
): ReturnPlan | { readonly refused: ReturnRefusal } {
  const { target, amount, currency, keep, anyway } = request;
  const { subscriptions } = facts;
  const isGoing = isIn(facts.goes);
  const running = new Map(
    subscriptions.flatMap((one) => one.lastPayments.map((payment) => [payment, one] as const)),
  );
  const asked = "payment" in target ? facts.payments.filter(({ id }) => id === target.payment) : [];

  /** Of a subscription, only what pays for the time that runs now belongs to its record. */
  const belongsTo = (records: readonly RecordName[]) => (payment: ArrivedPayment) =>
    payment.subscription === null
      ? payment.created.some(isIn(records)) || (payment.for !== null && isIn(records)(payment.for))
      : records.some((record) => isSameRecord(record, running.get(payment.id)?.record ?? null));

  const ofRecords = facts.payments.filter(
    belongsTo("record" in target && keep ? [target.record] : facts.goes),
  );
  const from = "record" in target ? ofRecords : keep ? asked : union(asked, ofRecords);
  const parts = from
    .toSorted((one, other) => other.paidAt - one.paidAt)
    .flatMap(({ id, holdings }) => holdings.map((holding) => ({ ...holding, payment: id })));
  const wanted = amount ?? totalOf(parts);

  if (currency !== null && from.some((payment) => payment.currency !== currency))
    return { refused: "currency" };
  if (wanted > totalOf(parts)) return { refused: "too_much" };
  if (keep)
    return { parts: takeParts(parts, wanted), removes: [], cancels: [], closes: [], ends: [] };

  if (amount === null && !anyway) {
    if (from.some(({ created }) => created.some(isGoing) && !created.every(isGoing)))
      return { refused: "bought_together" };
    const isSubscription = asked.some(({ subscription }) => subscription !== null);
    const others = from.filter((payment) => !asked.includes(payment));
    if (isSubscription && others.some(({ holdings }) => totalOf(holdings) > 0))
      return { refused: "takes_others" };
  }
  const over = subscriptions.filter(
    ({ record, lastPayments }) =>
      (record !== null && isGoing(record)) ||
      asked.some((payment) => lastPayments.includes(payment.id)),
  );
  return {
    parts: takeParts(parts, wanted),
    removes: facts.goes,
    cancels: from.map(({ id }) => id),
    closes: union(
      asked,
      from.filter(({ created }) => created.length > 0 && created.every(isGoing)),
    ).map(({ id }) => id),
    ends: over.map(({ id }) => id),
  };
}

const union = <Item>(one: readonly Item[], other: readonly Item[]) => [
  ...new Set([...one, ...other]),
];

function takeParts(parts: readonly ReturnPart[], amount: number): readonly ReturnPart[] {
  let missing = amount;
  return parts.flatMap((part) => {
    const taken = totalOf(take([part], missing));
    missing -= taken;
    return taken > 0 ? [{ ...part, amount: taken }] : [];
  });
}

/** The records that a refund of this payment cancels, without those that go with them. */
export function recordsOf(
  payment: ArrivedPayment,
  subscriptions: readonly PaidSubscription[],
): readonly RecordName[] {
  if (payment.subscription === null) return payment.created;
  const last = subscriptions.find(({ lastPayments }) => lastPayments.includes(payment.id));
  return last?.record && last.madeRecord && last.lastPayments.length === 1 ? [last.record] : [];
}

/**
 * Whose money a bank took, when it took back a payment. The payment's own goes first, and then what
 * it gave to later plans as credit.
 */
export function planTaken(
  payment: string,
  holders: readonly { readonly payment: string; readonly amount: number }[],
  amount: number,
) {
  const own = holders.filter((one) => one.payment === payment);
  const others = holders.filter((one) => one.payment !== payment);
  const all = [...own, ...others].map((one) => ({ source: one.payment, amount: one.amount }));
  return take(all, amount).map(({ source, amount: part }) => ({ payment: source, amount: part }));
}
