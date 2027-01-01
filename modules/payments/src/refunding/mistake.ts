import { Access } from "@repo/access";
import { exact } from "@repo/definition/numbers/server";
import type { Said } from "@repo/definition/texts";
import { newSecret } from "@repo/definition/values";
import { staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import { requireSinglePayment, sharesOrder } from "../books/order.ts";
import { type Attempt, type Deal, type Payment, recordFor } from "../books/rows.ts";
import { runTheirs } from "../books/theirs.ts";
import { doAt, remindJob } from "../jobs.ts";
import { announce } from "../receipts/announce.ts";
import { changeAccess } from "../renewing/access.ts";
import { periodOf } from "../renewing/calendar.ts";
import { cancelWithPart, owePart } from "../renewing/parts.ts";
import { saveSubscription } from "../renewing/saving.ts";
import { closeNextPayment } from "../renewing/stop.ts";
import { totalOf } from "../rules/money.ts";
import { withoutPause } from "../rules/renewals.ts";
import { askOrder } from "../settling/order-changed.ts";
import { siteTimeZone } from "../site.ts";
import type { readDue } from "../starting/due.ts";
import { forStaff } from "../texts/staff/index.ts";
import { refundAlert } from "./link.ts";
import { refundOnce } from "./refund.ts";

interface Mistake {
  readonly payment: Payment;
  /** How staff wrote it down. */
  readonly attempt: Attempt;
  readonly staff: string;
  readonly reason: string;
  /**
   * `owed`: the buyer still has to pay. `cancel`: what they bought goes too. `nothing`: whoever sold it
   * decides, as the shop does after a parcel.
   */
  readonly outcome: "owed" | "cancel" | "nothing";
  readonly due: Effect.Success<ReturnType<typeof readDue>>;
}

const { said } = forStaff;
const refuse = (why: Said) => staffRefusal("condition", why);

/**
 * Takes away money that staff had written down and that never came. The payment stays in the books with
 * a refund of all of it beside it, because the buyer can have a receipt and an invoice by now. It gives
 * the ID of the payment that takes its place, or `null`.
 */
export const undoRecord = Effect.fnUntraced(function* (mistake: Mistake) {
  const { payment, staff, reason, outcome } = mistake;
  const { sql, payments, refunds, holdings, solved } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  if (outcome === "cancel") yield* requireSinglePayment(payment);
  const target = { payment: payment.id };
  const cause = { _tag: "mistake", name: staff, reason } as const;

  const back = yield* refunds.find(sql`source = ${payment.id}`);
  if (back.some(({ state }) => state === "done")) return yield* refuse(said("mistake.wentBack"));
  const own = (yield* holdings.of([payment.id])).get(payment.id) ?? [];
  const left = totalOf(own.filter(({ source }) => source === payment.id));
  if (left < exact(payment.amount).minus(payment.refunded).units)
    return yield* refuse(said("mistake.counted"));

  // Nobody has to give this back any more, because nobody ever had it.
  for (const one of back) {
    yield* refunds.update(one.id, {
      state: "done",
      cause,
      name: yield* nameFor("refund", one.attemptId, one.id, "mistake"),
      doneAt: now,
      lookAt: null,
      countsAt: one.countsAt ?? now,
    });
    yield* solved(refundAlert(one.id));
  }
  const amount = { minorUnits: left, currency: payment.currency };
  if (left > 0) yield* refundOnce({ target, amount, keep: true, once: "staff:mistake", cause });
  else {
    const news = { _tag: "refunded", amount: 0, mistaken: true } as const;
    yield* announce(news, ["mistake", payment.id], target);
  }
  yield* payments.update(payment.id, { mistaken: true });

  if (outcome === "nothing") return null;
  if (outcome === "owed") return yield* oweAgain(mistake, now);
  yield* refundOnce({
    target,
    // What others paid for the same thing stays until staff give it back.
    amount: { ...amount, minorUnits: 0 },
    keep: false,
    once: "staff:mistake:cancel",
    cause: { _tag: "staff", name: staff },
  });
  yield* cancelWithPart(payment);
  // The refund only told the shop. It can still refuse, and then nothing of this was saved.
  yield* askOrder(payment.goods);
  return null;
});

/** Makes the payment that takes the place of this one, with the same thing, price and day. */
const oweAgain = Effect.fnUntraced(function* (
  { payment, attempt, staff, due }: Mistake,
  now: number,
) {
  const { sql, payments, note } = yield* Books;
  const { purchase } = payment;
  const started =
    purchase === null ? [] : yield* payments.find(sql`purchase = ${purchase} AND state = 'open'`);
  const [other] = started;
  // The site has asked for the same bill again already.
  if (other && recordFor(payment)) {
    yield* payments.update(payment.id, { instead: other.id });
    return other.id;
  }
  const id = yield* nameFor("payment", payment.id, "again");
  const bill: Payment = {
    ...payment,
    id,
    secret: newSecret(20),
    purchase: other || payment.every !== null ? null : purchase,
    bill: payment.bill ?? `again:${payment.id}`,
    price: payment.amount,
    firstPrice: null,
    credit: 0,
    terms: id,
    refunded: 0,
    goods: null,
    creates: [],
    heldUntil: null,
    opens: null,
    opensUntil: null,
    every: null,
    times: null,
    state: "open",
    cancelledAt: null,
    subscriptionId: null,
    renewal: false,
    deal: null,
    dueOn: null,
    remindAt: null,
    paidBy: null,
    paidAt: null,
    version: 0,
  };
  const again: Payment = { ...bill, ...(yield* sameThing({ payment, attempt, due }, id, now)) };
  yield* payments.insert(again);
  if (again.remindAt !== null) yield* doAt(remindJob, id, again.remindAt);
  yield* sql`UPDATE payments_created SET payment_id = ${id} WHERE payment_id = ${payment.id}`;
  yield* payments.update(payment.id, { instead: id, cancelledAt: now });
  yield* note({ payment: id }, { _tag: "asked_again", staff });
  yield* askOrder(payment.goods);
  return id;
});

/** Takes back what the payment had bought, and gives what the new one has to say to buy it again. */
const sameThing = Effect.fnUntraced(function* (
  {
    payment,
    attempt,
    due: { dueOn, remindAt, ends },
  }: Pick<Mistake, "payment" | "attempt" | "due">,
  id: string,
  now: number,
) {
  const { goods, accountId, opens, opensUntil, every } = payment;
  if (goods !== null) {
    if (yield* sharesOrder(payment)) return { goods };
    return { dueOn, remindAt, goods, heldUntil: ends };
  }
  if (every !== null) {
    const deal = attempt.deal ?? payment.deal;
    const owed = deal && (yield* owePeriod(payment, deal, id, now));
    if (owed) return planOf(payment, owed);
  }
  const part = yield* owePart(payment);
  if (part)
    // The last one that is missing has a week, as a membership does.
    return {
      subscriptionId: payment.subscriptionId,
      ...(!part.isLastMissing && { dueOn, remindAt }),
    };
  if (every !== null) return { dueOn, remindAt };
  if (accountId !== null && opens)
    yield* runTheirs(
      (yield* Access).end({ accountId, kind: "payment", id: payment.id }, "refunded"),
    );
  const [made, ...more] = payment.creates;
  const isOne = made !== undefined && !more.length;
  return {
    dueOn,
    remindAt,
    opens,
    opensUntil,
    // Nobody else can have its place meanwhile, so it doesn't wait for ever.
    ...(isOne && { forCollection: made.collection, forId: made.id, heldUntil: ends }),
  };
});

const planOf = ({ price, opens, every, times, subscriptionId, renewal }: Payment, deal: Deal) => ({
  price,
  opens,
  every,
  times,
  subscriptionId,
  renewal,
  deal,
});

/**
 * The period that a membership is in counts as unpaid again. It gives what the new payment pays for, or
 * `null` if another one was paid since, or if the membership is over. Then the money is only a bill.
 */
const owePeriod = Effect.fnUntraced(function* (
  payment: Payment,
  deal: Deal,
  id: string,
  now: number,
) {
  const { sql, payments, subscriptions, note } = yield* Books;
  const one = yield* subscriptions.one(payment.subscriptionId);
  const isRunning = one?.state === "active" && one.replacedBy === null;
  if (!isRunning || one.lastPayment !== payment.id || payment.credit > 0 || deal.stops.length)
    return null;
  if ((yield* payments.one(one.nextPayment))?.state === "processing")
    return yield* refuse(said("mistake.processing"));
  yield* closeNextPayment(one);
  const before = yield* payments.find(sql`subscription_id = ${one.id} AND state = 'paid'
    AND mistaken = 0 AND id <> ${payment.id}`);
  // A pause may have moved it since.
  const paid = withoutPause(one, { now, timeZone: yield* siteTimeZone });
  const { paidFrom: starts, paidUntil: until, countedFrom: from, periods } = paid;
  const owed = {
    countedFrom: from,
    periods: Math.max(0, periods - 1),
    timesPaid: Math.max(0, one.timesPaid - 1),
    paidFrom: starts,
    paidUntil: starts,
    lastPayment: before.at(-1)?.id ?? null,
    nextPayment: id,
    pausedUntil: null,
    owedSince: now,
    failedAt: now,
    failures: 0,
  };
  yield* saveSubscription(one.id, owed);
  yield* changeAccess(one, periodOf({ ...one, ...owed }));
  yield* note({ payment: payment.id, subscription: one.id }, { _tag: "owed" });
  return { ...deal, waits: false, starts, until, calendar: { from, periods } };
});
