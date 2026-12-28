import { hour } from "@repo/definition/values";
import { transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { mayBePaid } from "../books/may-be-paid.ts";
import { nameFor } from "../books/names.ts";
import { newAttempt, type Attempt, type Subscription } from "../books/rows.ts";
import { doAt, renewJob, settleJob } from "../jobs.ts";
import { compareAfterRestore } from "../notices/compare.ts";
import type { Charge } from "../provider/index.ts";
import { announce } from "../receipts/announce.ts";
import { canBePaid } from "../rules/attempts.ts";
import { afterReminder } from "../rules/renewals.ts";
import { deliver } from "../settling/arrive.ts";
import { close, settle } from "../settling/settle.ts";
import { endAccess, giveAccess } from "./access.ts";
import {
  awaitingCancellation,
  endsUnpaid,
  knownRenewal,
  renewalOf,
  periodOf,
  stepOf,
} from "./calendar.ts";
import { nextPaymentOf } from "./next-payment.ts";
import { endNow, finish } from "./over.ts";
import { goOn } from "./pause.ts";
import { saveSubscription } from "./saving.ts";

/** An attempt has a clock of its own, and its answer sets the next step. This is for one that got lost. */
const untilAnswered = 24 * hour;

/** Does what is due for a subscription: charge it, send a link, start it or end it. */
export const doWhatIsDue = Effect.fnUntraced(function* (id: string) {
  const plan = yield* (yield* Books).subscriptions.one(id);
  if (!plan || plan.nextAt === null) return;
  if (plan.provider !== null && (plan.state === "active" || plan.state === "waiting")) {
    const { kind } = yield* knownRenewal(plan);
    // Even a held plan can have a paid period missing from the backup.
    if (kind === "automatic" || kind === "held") yield* compareAfterRestore(plan.provider);
  }
  const next = yield* transaction(prepareCharge(id));
  if (!next) return;
  const { attempt, one } = next;
  if (!one) return yield* Effect.asVoid(settle(attempt.id));
  // The buyer opened the page to pay it themselves, or the last charge isn't finished.
  const isOpen = attempt.state === "open";
  yield* isOpen ? close(attempt) : settle(attempt.id);
  const now = yield* Clock.currentTimeMillis;
  yield* transaction(
    Effect.gen(function* () {
      const later = yield* (yield* Books).subscriptions.one(id);
      if (later?.nextAt != null && later.version === one.version)
        yield* postpone(id, now + (isOpen ? hour : untilAnswered));
    }),
  );
});

/** All that needs no bank. It gives the subscription back if it has to be charged. */
const doNow = Effect.fnUntraced(function* (id: string) {
  const one = yield* (yield* Books).subscriptions.one(id);
  if (!one || one.nextAt === null || one.state === "replaced") return null;
  if (one.state === "ended") {
    yield* finish(one);
    return null;
  }
  const renewal = yield* renewalOf(one);
  const step = stepOf(one, renewal);
  if (!step) return null;
  const now = yield* Clock.currentTimeMillis;
  if (step.at > now) yield* postpone(id, step.at);
  else if (yield* isChanging(one)) yield* postpone(id, now + hour);
  else if ((step.what === "charge" || step.what === "remind") && (yield* awaitingCancellation(id)))
    yield* postpone(id, now + hour);
  else if (step.what === "go_on") yield* goOn(one, null);
  else if (step.what === "charge") return one;
  else if (step.what === "warn") yield* warn(one);
  else if (step.what === "remind") yield* remind(one);
  else if (step.what === "start") yield* start(one);
  else yield* end(one, renewal.kind === "held" || !one.renews);
  return null;
});

const postpone = Effect.fnUntraced(function* (id: string, at: number) {
  const { subscriptions } = yield* Books;
  yield* subscriptions.update(id, { nextAt: at });
  yield* doAt(renewJob, id, at);
});

/** Somebody is on the page of a provider for a plan that would replace this one. */
const isChanging = Effect.fnUntraced(function* ({ changing }: Subscription) {
  const attempt = yield* (yield* Books).attempts.one(changing);
  return attempt !== null && canBePaid(attempt);
});

/**
 * Writes down a charge before anybody asks for it. If another attempt can still be paid, it gives that
 * one, with the subscription as it was.
 */
const prepareCharge = Effect.fnUntraced(function* (subscription: string) {
  const one = yield* doNow(subscription);
  if (!one) return null;
  const { sql, payments, subscriptions, attempts, note } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const { payment, isNew } = yield* nextPaymentOf(one);
  const before = isNew ? [] : yield* attempts.find(sql`payment_id = ${payment.id}`);
  const running = before.find(canBePaid);
  if (running) return { attempt: running, one };
  const { method, provider, account } = one;
  if (!method || provider === null || account === null) return null;
  const { amount } = payment;
  if (amount === 0) {
    // The unused time of an older plan covers all of it.
    yield* Effect.orDie(deliver(payment, null, payment.deal));
    return null;
  }

  const number = before.filter(({ kind }) => kind === "charge").length;
  const id = yield* nameFor("charge", payment.terms, number);
  const asked: Charge = {
    id,
    amount: { minorUnits: amount, currency: one.currency },
    description: one.title,
    method,
    buyer: { email: one.buyerEmail, name: one.buyerName },
  };
  yield* isNew
    ? payments.insert({ ...payment, state: "processing" })
    : payments.update(payment.id, { state: "processing", closedBecause: null });
  yield* subscriptions.update(one.id, { nextPayment: payment.id });
  yield* postpone(one.id, now + untilAnswered);
  const attempt: Attempt = newAttempt({
    id,
    paymentId: payment.id,
    subscriptionId: one.id,
    kind: "charge",
    number,
    provider,
    account,
    amount,
    currency: one.currency,
    asked,
    terms: payment.terms,
    deal: payment.deal,
    lookAt: now,
    createdAt: now,
  });
  yield* attempts.insert(attempt);
  yield* doAt(settleJob, id);
  yield* note(
    { payment: payment.id, subscription: one.id },
    { _tag: "charged", card: method.label },
  );
  return { attempt, one: null };
});

const warn = Effect.fnUntraced(function* (one: Subscription) {
  const { note } = yield* Books;
  const about = { subscription: one.id };
  yield* saveSubscription(one.id, { warns: false });
  yield* announce("charge_soon", [one.id, one.paidUntil], about);
  yield* note(about, { _tag: "warned" });
});

const remind = Effect.fnUntraced(function* (one: Subscription) {
  const { payments, note } = yield* Books;
  const { payment, isNew } = yield* nextPaymentOf(one);
  const now = yield* Clock.currentTimeMillis;
  // The bank may still say yes to a charge from before the buyer wanted to pay another way.
  if (payment.state === "processing") return yield* postpone(one.id, now + untilAnswered);
  if (!isNew && (yield* mayBePaid([payment.id])).has(payment.id))
    return yield* postpone(one.id, now + hour);
  // The last day to pay went by while a provider was silent, or while Pakshi didn't run.
  if (one.reminders > 0 && now >= endsUnpaid(one)) return yield* end(one, false);
  const reminders = afterReminder(one, now);
  const about = { payment: payment.id, subscription: one.id };
  yield* isNew
    ? payments.insert(payment)
    : payments.update(payment.id, { state: "open", closedBecause: null });
  yield* saveSubscription(one.id, { nextPayment: payment.id, reminders });
  yield* announce("to_pay", [payment.id, reminders], about, { first: reminders === 1 });
  yield* note(about, { _tag: "link_sent" });
});

/** The time of the older plans is over, and this one takes their place. */
const start = Effect.fnUntraced(function* (one: Subscription) {
  const { sql, subscriptions, note } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const olds = yield* subscriptions.find(sql`replaced_by = ${one.id} AND state = 'active'
    AND paid_until <= ${now}`);
  yield* saveSubscription(one.id, { state: "active" });
  yield* note({ subscription: one.id }, { _tag: "took_over" });
  yield* giveAccess(one, periodOf(one)).pipe(
    // The site no longer has what it opens. Staff see that when the site is deployed.
    Effect.catchTag("Refusal", () => Effect.void),
  );
  for (const old of olds) yield* replace(old);
});

/** The time of a plan is over, and another one has its place. No event says that it ended. */
const replace = Effect.fnUntraced(function* (one: Subscription) {
  yield* saveSubscription(one.id, {
    state: "replaced",
    endedAt: yield* Clock.currentTimeMillis,
  });
  yield* endAccess(one, "not_renewed");
});

const end = Effect.fnUntraced(function* (one: Subscription, stopped: boolean) {
  const { payments, subscriptions } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const payment = yield* payments.one(one.nextPayment);
  // The bank may still say yes, so nothing ends before it has answered.
  if (payment?.state === "processing") return yield* postpone(one.id, now + untilAnswered);
  if (payment?.state === "open" && (yield* mayBePaid([payment.id])).has(payment.id))
    return yield* postpone(one.id, now + hour);
  if (one.replacedBy !== null) {
    const next = yield* subscriptions.one(one.replacedBy);
    // This one ends and the next one starts together, so that nobody is without access in between.
    if (next?.state === "waiting" && next.startsAt <= now) return yield* start(next);
    return yield* replace(one);
  }
  yield* endNow(one, stopped ? "not_renewed" : "payment_failed");
  const over = yield* subscriptions.one(one.id);
  if (over) yield* finish(over);
});
