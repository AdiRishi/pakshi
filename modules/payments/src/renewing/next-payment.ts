import { newSecret } from "@repo/definition/values";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { names, type Names } from "../books/names.ts";
import { recordOf, recurringTerms, type Payment, type Subscription } from "../books/rows.ts";
import { comingPeriod, hasBegun } from "../rules/renewals.ts";
import { siteTax, siteTimeZone } from "../site.ts";

/** When a plan ends if it doesn't renew. Money on its way pays for a period that has begun. */
export const endOfPlan = Effect.fnUntraced(function* (one: Subscription) {
  const payment = yield* (yield* Books).payments.one(one.nextPayment);
  const counts = payment?.state === "processing" && hasBegun(one, yield* Clock.currentTimeMillis);
  return counts && payment.deal ? payment.deal.until : one.paidUntil;
});

/** The bank has yet to answer about the next period. */
export const isBeingPaid = Effect.fnUntraced(function* ({ nextPayment }: Subscription) {
  return (yield* (yield* Books).payments.one(nextPayment))?.state === "processing";
});

/** The ID of the payment for the period that comes next. It is the same after a restore. */
export const nextPaymentId = ({ nameFor }: Names, one: Subscription) =>
  one.nextPayment === null
    ? nameFor("payment", one.id, one.countedFrom, one.periods + 1)
    : Effect.succeed(one.nextPayment);

/** The payment for the period that comes next. */
export const nextPaymentOf = Effect.fnUntraced(function* (one: Subscription) {
  const id = yield* nextPaymentId(yield* names, one);
  // It is closed if the buyer stopped the plan and then changed their mind.
  const known = yield* (yield* Books).payments.one(id);
  if (known) return { payment: known, isNew: false };
  const now = yield* Clock.currentTimeMillis;
  const calendar = { from: one.countedFrom, periods: one.periods };
  const period = comingPeriod(
    { ...one, calendar },
    {
      now: one.scheduleZone === null ? now : one.paidUntil,
      timeZone: one.scheduleZone ?? (yield* siteTimeZone),
    },
  );
  const record = recordOf(one);
  const payment: Payment = {
    id,
    purchase: null,
    extension: one.extension,
    secret: newSecret(20),
    ...recurringTerms(one),
    tax: yield* siteTax,
    firstPrice: null,
    amount: one.price,
    credit: 0,
    terms: id,
    refunded: 0,
    goods: null,
    bill: null,
    creates: [],
    heldUntil: null,
    opensUntil: null,
    every: one.every,
    forCollection: record?.collection ?? null,
    forId: record?.id ?? null,
    once: one.once,
    buyerName: one.buyerName,
    nameIsGiven: one.nameIsGiven,
    buyerEmail: one.buyerEmail,
    buyerPlace: one.buyerPlace,
    billing: one.billing,
    accountId: one.accountId,
    guest: one.guest,
    metadata: one.metadata,
    returnTo: one.returnTo,
    cameFrom: "/",
    language: one.language,
    followsBrowser: false,
    state: "open",
    failedAt: null,
    closedBecause: null,
    cancelledAt: null,
    mistaken: false,
    instead: null,
    subscriptionId: one.id,
    renewal: true,
    deal: { ...period, waits: false, due: one.price, stops: [], cancels: [] },
    dueOn: null,
    remindAt: null,
    paidBy: null,
    createdAt: now,
    paidAt: null,
    version: 0,
  };
  return { payment, isNew: true };
});

/** The first request sets the tax on a deferred payment. Retries keep that rate. */
export const requestPayment = Effect.fnUntraced(function* (
  { payment, isNew }: Effect.Success<ReturnType<typeof nextPaymentOf>>,
  state: "processing" | "open",
) {
  const { payments } = yield* Books;
  yield* isNew
    ? payments.insert({ ...payment, state })
    : payments.update(payment.id, {
        state,
        closedBecause: null,
        ...(payment.state === "waiting" && { tax: yield* siteTax }),
      });
});
