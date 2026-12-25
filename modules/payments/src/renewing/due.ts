import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { again, Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import { nameFor } from "../books/names.ts";
import { newAttempt, type Payment, type Subscription } from "../books/rows.ts";
import { actAt } from "../jobs.ts";
import { compareAfterRestore } from "../notices/compare.ts";
import type { Charge } from "../provider/index.ts";
import { Providers } from "../providers.ts";
import { announce } from "../receipts/announce.ts";
import { canBePaid } from "../rules/attempts.ts";
import { afterReminder } from "../rules/renewals.ts";
import { deliver } from "../settling/arrive.ts";
import { close, settle } from "../settling/settle.ts";
import { endAccess, giveAccess } from "./access.ts";
import { hoursToCharge, periodOf, stepOf } from "./calendar.ts";
import { nextPaymentOf } from "./next-payment.ts";
import { endNow, finish } from "./over.ts";
import { saveSubscription } from "./saving.ts";

const hour = 3_600_000;
/** An attempt has a clock of its own, and its answer sets the next step. This is for one that got lost. */
const untilAnswered = 24 * hour;

/** Does what is due for a subscription: charge it, send a link, start it or end it. */
export const doWhatIsDue = (id: string) =>
  again(
    Effect.gen(function* () {
      const one = yield* (yield* Books).subscriptions.one(id);
      if (!one || one.nextAt === null) return;
      if (one.state === "ended") return yield* finish(one);
      if (one.state === "replaced") return;
      const step = stepOf(one, yield* hoursToCharge(one));
      const now = yield* Clock.currentTimeMillis;
      if (step.at > now) return yield* postpone(one, step.at);
      if (yield* isChanging(one)) return yield* postpone(one, now + hour);
      switch (step.what) {
        case "charge":
          // The provider may know that this period is paid.
          if (one.provider !== null && (yield* compareAfterRestore(one.provider)))
            return yield* postpone(one, now);
          return yield* charge(one);
        case "remind":
          return yield* remind(one);
        case "start":
          return yield* start(one);
        case "end":
          return yield* end(one);
      }
    }),
  );

const postpone = Effect.fnUntraced(function* (one: Subscription, at: number) {
  const { save, subscriptions } = yield* Books;
  yield* save(
    together(subscriptions.change(one, { nextAt: at }), yield* actAt("subscription", one.id, at)),
  );
});

/** Somebody is on the page of a provider for a plan that would replace this one. */
const isChanging = Effect.fnUntraced(function* ({ changing }: Subscription) {
  const attempt = yield* (yield* Books).attempts.one(changing);
  return attempt !== null && canBePaid(attempt);
});

const charge = Effect.fnUntraced(function* (one: Subscription) {
  const { sql, save, payments, subscriptions, attempts, note } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const { payment, isNew } = yield* nextPaymentOf(one);
  const before = isNew ? [] : yield* attempts.find(sql`payment_id = ${payment.id}`);
  const running = before.find(canBePaid);
  if (running) {
    // The buyer opened the page to pay it themselves, or the last charge isn't finished.
    const provider = yield* (yield* Providers).get(running.provider);
    if (running.state === "open") yield* close(provider, running);
    else yield* settle(running.id);
    const later = yield* subscriptions.one(one.id);
    if (later?.nextAt != null && later.version === one.version)
      yield* postpone(later, now + (running.state === "open" ? hour : untilAnswered));
    return;
  }
  const { method, provider, account } = one;
  if (!method || provider === null || account === null) return;
  const { amount } = payment;
  if (amount === 0) return yield* payNothing(payment);

  const number = before.filter(({ kind }) => kind === "charge").length;
  const id = yield* nameFor("charge", payment.id, number);
  const asked: Charge = {
    id,
    amount: { minor: amount, currency: one.currency },
    description: one.title,
    method,
    buyer: { email: one.buyerEmail, name: one.buyerName },
  };
  yield* save(
    together(
      isNew
        ? payments.insert({ ...payment, state: "processing" })
        : payments.change(payment, { state: "processing", closedBecause: null }),
      subscriptions.change(one, { nextPayment: payment.id, nextAt: now + untilAnswered }),
      yield* actAt("subscription", one.id, now + untilAnswered),
      attempts.insert(
        newAttempt({
          id,
          paymentId: payment.id,
          subscriptionId: one.id,
          kind: "charge",
          number,
          provider,
          account,
          amount,
          currency: one.currency,
          asked: JSON.stringify(asked),
          terms: payment.terms,
          deal: payment.deal,
          lookAt: now,
          createdAt: now,
        }),
      ),
      yield* actAt("attempt", id),
      yield* note(
        { payment: payment.id, subscription: one.id },
        `Pakshi asked for the money with ${method.label}.`,
      ),
    ),
  );
  yield* settle(id);
});

/** The unused time of an older plan covers all of it. */
const payNothing = Effect.fnUntraced(function* (payment: Payment) {
  yield* (yield* Books).save(yield* Effect.orDie(deliver(payment, null, payment.deal)));
});

const remind = Effect.fnUntraced(function* (one: Subscription) {
  const { save, payments, note } = yield* Books;
  const { payment, isNew } = yield* nextPaymentOf(one);
  const reminders = afterReminder(one, yield* Clock.currentTimeMillis);
  const about = { payment: payment.id, subscription: one.id };
  yield* save(
    together(
      isNew
        ? payments.insert(payment)
        : payments.change(payment, { state: "open", closedBecause: null }),
      yield* saveSubscription(one, { nextPayment: payment.id, reminders }),
      yield* announce("to_pay", [payment.id, reminders], about, { first: reminders === 1 }),
      yield* note(about, "The buyer got a link to pay for the next period."),
    ),
  );
});

/** The time of the older plans is over, and this one takes their place. */
const start = Effect.fnUntraced(function* (one: Subscription) {
  const { sql, save, subscriptions, note } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const olds = yield* subscriptions.find(sql`replaced_by = ${one.id} AND state = 'active'
    AND paid_until <= ${now}`);
  yield* save(
    together(
      yield* saveSubscription(one, { state: "active" }),
      yield* note({ subscription: one.id }, "It took the place of the older plan."),
      yield* giveAccess(one, periodOf(one)).pipe(
        // The site no longer has what it opens. Staff see that when the site is deployed.
        Effect.catchTag("Refusal", () => Effect.succeed([])),
      ),
      yield* Effect.forEach(olds, replace),
    ),
  );
});

/** The time of a plan is over, and another one has its place. No event says that it ended. */
const replace = Effect.fnUntraced(function* (one: Subscription) {
  return together(
    yield* saveSubscription(one, {
      state: "replaced",
      endedAt: yield* Clock.currentTimeMillis,
    }),
    yield* endAccess(one, "not_renewed"),
  );
});

const end = Effect.fnUntraced(function* (one: Subscription) {
  const { save, payments, subscriptions } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const payment = yield* payments.one(one.nextPayment);
  // The bank may still say yes, so nothing ends before it has answered.
  if (payment?.state === "processing") return yield* postpone(one, now + untilAnswered);
  if (one.replacedBy !== null) {
    const next = yield* subscriptions.one(one.replacedBy);
    // One batch ends this one and starts the next, so that nobody is without access in between.
    if (next?.state === "waiting" && next.startsAt <= now) return yield* start(next);
    return yield* save(yield* replace(one));
  }
  yield* save(yield* endNow(one, one.renews ? "payment_failed" : "not_renewed"));
  const over = yield* subscriptions.one(one.id);
  if (over) yield* finish(over);
});
