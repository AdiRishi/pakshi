import { Access } from "@repo/access";
import { Accounts } from "@repo/accounts";
import { accounts } from "@repo/accounts/contract";
import { records } from "@repo/data/contract";
import { sumOf } from "@repo/definition/numbers/server";
import { ask, Call, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { boughtInParts, paidByName } from "../books/in-parts.ts";
import { nameFor } from "../books/names.ts";
import {
  newRefund,
  recordFor,
  type Attempt,
  type Deal,
  type Payment,
  type Subscription,
  type UnusableReason,
} from "../books/rows.ts";
import { runTheirs } from "../books/theirs.ts";
import { doAt, sendRefundJob } from "../jobs.ts";
import type { SavedMethod } from "../provider/index.ts";
import { announce } from "../receipts/announce.ts";
import { savePart, saveRequest } from "../refunding/approval.ts";
import { changeAccess } from "../renewing/access.ts";
import { beginPlan, moveCredit, type Collector } from "../renewing/begin.ts";
import { periodOf } from "../renewing/calendar.ts";
import { countPart } from "../renewing/parts.ts";
import { saveSubscription } from "../renewing/saving.ts";
import { closeOwedParts } from "../renewing/stop.ts";
import { isExpected, rejectionReason } from "../rules/attempts.ts";
import { covers, opensOf } from "../rules/opens.ts";
import { isLastPart } from "../rules/renewals.ts";
import { saleOf } from "../starting/sale.ts";
import { NotAsAgreed } from "./not-as-agreed.ts";
import { askOrder } from "./order-changed.ts";
import { freePlaces } from "./places.ts";
import { asPaidBy, buyerIn, isForAnother } from "./whose.ts";

/** Money that a provider has for us. */
export interface Arrived {
  readonly attempt: Attempt;
  readonly at: number;
  /** `null` for money that staff took. */
  readonly reference: string | null;
  readonly method: SavedMethod | null;
  readonly scheduleZone?: string;
}

/** Writes down that the money of an attempt is there. */
const attemptIsPaid = Effect.fnUntraced(function* ({ attempt, at, reference }: Arrived) {
  const { subscriptions, attempts } = yield* Books;
  yield* attempts.update(attempt.id, {
    state: "paid",
    paidAt: at,
    reference,
    lookAt: null,
    silentSince: null,
  });
  yield* subscriptions.clearChanging(attempt.id);
});

/**
 * What a payment opens needs somebody who has it. If the business sold it to an address that the site
 * doesn't know, the person is added, as staff do it, and it waits until they sign in.
 */
const withAccount = Effect.fnUntraced(function* (payment: Payment) {
  const { accountId, opens, buyerEmail: email, buyerName: name, language } = payment;
  if (accountId !== null || email === null) return payment;
  if (opens === null) {
    if ((yield* Call).release.definition.accounts?.join !== "app") return payment;
    const { findByEmail } = yield* Accounts;
    const user = yield* findByEmail(email, { proven: true });
    return user ? { ...payment, accountId: user, guest: null } : payment;
  }
  const { id } = yield* ask(accounts, "find_or_add", { email, name, phone: null, language });
  return { ...payment, accountId: id, guest: null };
});

/**
 * Everything that happens when a payment is paid, all of it or nothing: the money is written down,
 * records are saved, access opens and plans change. The payment gets its buyer from whoever paid.
 * `arrived` is `null` if there was nothing to charge, and then `found` has its buyer already.
 */
export const deliver = Effect.fnUntraced(function* (
  found: Payment,
  arrived: Arrived | null,
  deal: Deal | null,
) {
  const { sql, payments, holdings, note } = yield* Books;
  const because = rejectionReason(found, arrived?.attempt);
  if (because !== null) return yield* new NotAsAgreed({ because });
  const payer = arrived?.attempt.payer ?? null;
  if (!arrived) yield* payments.pinTerms(found.id);
  const bought = asPaidBy(yield* payments.offered(found), payer);
  const forAnother = isForAnother(bought, payer);
  const payment = yield* withAccount(bought);

  const amount = arrived?.attempt.amount ?? 0;
  const paidAt = arrived?.at ?? (yield* Clock.currentTimeMillis);
  if (arrived) yield* attemptIsPaid(arrived);
  if (amount > 0) yield* holdings.add(payment.id, payment.id, amount);
  const subscriptionId = yield* deliverPlanOrAccess(payment, arrived, deal, forAnother);
  if (payment.creates.length) yield* ask(records, "keep", { records: payment.creates, hold: null });
  for (const { collection, id } of payment.creates)
    yield* sql`INSERT INTO payments_created (payment_id, collection, record_id)
      VALUES (${payment.id}, ${collection}, ${id})`;

  const about = { payment: payment.id, subscription: subscriptionId };
  if (payment.every !== null && payment.subscriptionId === null && deal?.waits) {
    yield* payments.update(payment.id, {
      ...buyerIn(payment),
      state: "waiting",
      // Setup pinned its own terms. A backup must already know the revision used for billing.
      terms: yield* nameFor("first_period", payment.terms),
      amount: deal.due,
      deal,
      subscriptionId,
    });
    yield* note(about, { _tag: "starts_later" });
    return yield* announce({ _tag: "starts_later" }, [payment.id], about);
  }
  yield* payments.update(payment.id, {
    ...buyerIn(payment),
    state: "paid",
    amount,
    credit: sumOf(deal?.stops.map((stop) => stop.credit) ?? []),
    paidAt,
    paidBy: arrived?.attempt.id ?? null,
    failedAt: null,
    heldUntil: null,
    subscriptionId,
  });
  yield* askOrder(payment.goods);
  yield* note(about, { _tag: arrived ? "arrived" : "nothing_to_pay" });
  yield* announce({ _tag: "paid" }, [payment.id], about);
}, transaction);

/**
 * What somebody gets for the money, besides the records that it creates. It gives the ID of their
 * subscription.
 */
const deliverPlanOrAccess = Effect.fnUntraced(function* (
  payment: Payment,
  arrived: Arrived | null,
  deal: Deal | null,
  forAnother: boolean,
) {
  if (payment.every === null) {
    if (payment.subscriptionId !== null)
      return yield* countPart(payment.subscriptionId, payment.id);
    yield* openOnce(payment);
    return null;
  }
  if (!deal) return yield* Effect.die(new Error(`Payment ${payment.id} has no deal.`));
  const collector = arrived && {
    provider: arrived.attempt.provider,
    account: arrived.attempt.account,
    // Whoever has the plan can have changed since they agreed, for example because somebody signed in.
    method: forAnother ? null : arrived.method,
    approvedBy:
      !forAnother && arrived.method && arrived.attempt.agreementAfter !== null
        ? arrived.attempt.id
        : null,
  };
  if (payment.subscriptionId === null) {
    yield* checkNotTheirs(payment);
    return yield* beginPlan(
      payment,
      deal,
      collector,
      forAnother ? null : (arrived?.scheduleZone ?? null),
    );
  }
  const { subscriptions } = yield* Books;
  const one = yield* subscriptions.one(payment.subscriptionId);
  if (!one) return yield* Effect.die(new Error(`Payment ${payment.id} renews nothing.`));
  yield* renew(one, payment, deal, {
    collector: arrived?.attempt.kind === "checkout" ? collector : null,
    isForAnother: forAnother,
  });
  return one.id;
});

/** They can have bought the same thing in another way while the page of the bank was open. */
const checkNotTheirs = Effect.fnUntraced(function* (payment: Payment) {
  const { accountId, opens, creates, price } = payment;
  const sale = saleOf(payment);
  if (yield* boughtInParts(accountId, sale))
    return yield* new NotAsAgreed({ because: "same_plan" });
  if ((yield* paidByName(sale)) !== null) return yield* new NotAsAgreed({ because: "owned" });
  if (accountId === null || !opens || creates.length || recordFor(payment) || price === 0) return;
  const access = yield* Access;
  const owns = opensOf(yield* access.forGood(accountId));
  if (covers(owns, opens)) return yield* new NotAsAgreed({ because: "owned" });
});

const openOnce = Effect.fnUntraced(function* (payment: Payment) {
  const { id, accountId, opens, opensUntil } = payment;
  yield* checkNotTheirs(payment);
  if (!opens || accountId === null) return;
  const access = yield* Access;
  const until = opensUntil === null ? null : new Date(opensUntil);
  yield* runTheirs(access.give({ accountId, kind: "payment", id }, opens, { until }));
});

interface Renewing {
  readonly collector: Collector | null;
  readonly isForAnother: boolean;
}
/** Pays the next period of a plan, or the first one of a plan that waited. */
const renew = Effect.fnUntraced(function* (
  one: Subscription,
  payment: Payment,
  deal: Deal,
  { collector, isForAnother: forAnother }: Renewing,
) {
  if (one.state === "ended" || one.state === "replaced" || one.nextPayment !== payment.id)
    return yield* new NotAsAgreed({ because: "plan_over" });
  const { sql, subscriptions } = yield* Books;
  const olds = deal.stops.length
    ? yield* subscriptions.find(sql`replaced_by = ${one.id} AND state = 'active'`)
    : [];
  const credits = deal.stops
    .filter(({ credit }) => credit > 0)
    .map(({ id, credit }) => ({ credit, old: olds.find((found) => found.id === id) }));
  const paid = {
    countedFrom: deal.calendar.from,
    periods: deal.calendar.periods,
    paidFrom: deal.starts,
    paidUntil: deal.until,
    timesPaid: one.timesPaid + 1,
    owedSince: null,
  };
  const isLast = isLastPart(one);
  yield* saveSubscription(one.id, {
    ...paid,
    ...(isLast && { renews: false }),
    lastPayment: payment.id,
    nextPayment: null,
    failedAt: null,
    failures: 0,
    reminders: 0,
    warns: one.every === "year",
    // Somebody else has helped out, so its owner says again how they pay the next one.
    ...(forAnother && { needsBuyer: true }),
    // They signed in with the address of the plan and paid for it, so it is theirs and their browser's
    // from before no more.
    ...(one.accountId === null &&
      payment.accountId !== null && { accountId: payment.accountId, guest: null }),
    ...(collector?.method && { ...collector, needsBuyer: false }),
  });
  if (isLast) yield* closeOwedParts(one.id, payment.id);
  yield* moveCredit(
    payment.id,
    credits.map(({ old, credit }) => ({ from: old?.lastPayment ?? "", amount: credit })),
  );
  // The rest of their time has paid for this, so the clock ends them when this starts.
  for (const { old } of credits)
    if (old) yield* saveSubscription(old.id, { paidUntil: deal.starts });
  if (one.state === "active") yield* changeAccess(one, periodOf({ ...one, ...paid }));
});

/**
 * Money that nobody can deliver anything for goes back, all of it. If the payment was waiting for
 * it, that is written down as paid and refunded.
 */
export const refundAtOnce = Effect.fnUntraced(function* (
  payment: Payment,
  arrived: Arrived,
  because: UnusableReason,
) {
  const { payments, refunds, note } = yield* Books;
  const { attempt, at } = arrived;
  const { amount, currency } = attempt;
  const now = yield* Clock.currentTimeMillis;
  const about = { payment: payment.id, subscription: payment.subscriptionId };
  yield* attemptIsPaid(arrived);
  const wasExpected = isExpected(payment, attempt);
  if (wasExpected)
    yield* payments.update(payment.id, {
      ...buyerIn(asPaidBy(payment, attempt.payer)),
      state: "paid",
      amount,
      refunded: amount,
      paidAt: at,
      paidBy: attempt.id,
      heldUntil: null,
    });
  if (amount > 0) {
    const id = yield* nameFor("refund", attempt.id, "all");
    const { cause, request, approval } = yield* saveRequest(
      payment.id,
      { cause: { _tag: "unusable", because }, once: null, amount: null, keep: true },
      [],
      { request: id },
    );
    const refund = newRefund({
      id,
      request,
      paymentId: payment.id,
      source: payment.id,
      attemptId: attempt.id,
      amount,
      currency,
      kind: "undelivered",
      cause,
      lookAt: now,
      createdAt: now,
    });
    yield* savePart(refund);
    yield* refunds.insert(refund);
    yield* doAt(sendRefundJob, id);
    const { terms, payer } = attempt;
    const late = { approval, amount, terms, to: payer?.email ?? null };
    yield* announce({ _tag: "came_too_late", ...late }, [attempt.id], about);
  }
  if (wasExpected) yield* freePlaces(payment);
  yield* note(about, { _tag: "unusable", because });
});
