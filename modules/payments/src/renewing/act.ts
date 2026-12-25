import { Access } from "@repo/access";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { actAt } from "../act.ts";
import { again, Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import type { Payment, Subscription } from "../books/rows.ts";
import { compareWhatIsLate } from "../notices/compare.ts";
import type { Charge } from "../provider/index.ts";
import { Providers } from "../providers.ts";
import { afterReminder } from "../rules/renewals.ts";
import { deliver } from "../settling/arrive.ts";
import { reasonFor, saveSubscription } from "../settling/plan.ts";
import { close, settle } from "../settling/settle.ts";
import { hoursToCharge, periodOf, stepOf } from "./calendar.ts";
import { nextPaymentOf } from "./next-payment.ts";
import { endNow, finish } from "./over.ts";

const hour = 3_600_000;
/** An attempt has a clock of its own, and its answer sets the next step. This is for one that got lost. */
const untilAnswered = 24 * hour;
/** How old the last comparison with the provider may be when a card is charged. */
const beforeCharging = 5 * 60_000;

/** Does what is due for a subscription: charge it, send a link, start it or end it. */
export const actOnSubscription = (id: string) =>
  again(
    Effect.gen(function* () {
      const books = yield* Books;
      const one = yield* books.subscription(id);
      if (!one || one.nextAt === null) return;
      if (one.state === "ended") return yield* finish(books, one);
      if (one.state === "replaced") return;
      const step = stepOf(one, yield* hoursToCharge(one));
      if (step.at > books.now) return yield* postpone(books, one, step.at);
      if (yield* isChanging(books, one)) return yield* postpone(books, one, books.now + hour);
      switch (step.what) {
        case "charge":
          // After a restore, the provider may know that this period is paid.
          if (yield* compareWhatIsLate(beforeCharging))
            return yield* postpone(books, one, books.now);
          return yield* charge(books, one);
        case "remind":
          return yield* remind(books, one);
        case "start":
          return yield* start(books, one);
        case "end":
          return yield* end(books, one);
      }
    }),
  );

const postpone = Effect.fnUntraced(function* (books: Books, one: Subscription, at: number) {
  yield* books.batch([
    books.unchanged("payments_subscriptions", one),
    books.update("payments_subscriptions", one.id, { nextAt: at }),
    yield* actAt("subscription", one.id, at),
  ]);
});

/** Somebody is on the page of a provider for a plan that would replace this one. */
const isChanging = Effect.fnUntraced(function* (books: Books, one: Subscription) {
  if (one.changing === null) return false;
  const attempt = yield* books.attempt(one.changing);
  return attempt !== null && attempt.lookAt !== null && attempt.state !== "late";
});

const charge = Effect.fnUntraced(function* (books: Books, one: Subscription) {
  const { batch, now, insert, update, unchanged, attempts, sql, tell } = books;
  const { payment, isNew } = yield* nextPaymentOf(books, one);
  const before = isNew ? [] : yield* attempts(sql`payment_id = ${payment.id}`);
  const running = before.find(({ lookAt, state }) => lookAt !== null && state !== "late");
  if (running) {
    // The buyer opened the page to pay it themselves, or the last charge isn't finished.
    const provider = yield* (yield* Providers).get(running.provider);
    if (running.state === "open") yield* close(books, provider, running);
    else yield* settle(running.id);
    const later = yield* books.subscription(one.id);
    if (later?.nextAt != null && later.version === one.version)
      yield* postpone(books, later, now + (running.state === "open" ? hour : untilAnswered));
    return;
  }
  const { method, provider, account } = one;
  if (!method || provider === null || account === null) return;
  const about = { payment: payment.id, subscription: one.id };
  const { amount } = payment;
  if (amount === 0) return yield* payNothing(books, payment);

  const number = before.filter(({ kind }) => kind === "charge").length;
  const id = yield* nameFor("charge", payment.id, number);
  const asked: Charge = {
    id,
    amount: { minor: amount, currency: one.currency },
    description: one.title,
    method,
    buyer: { email: one.buyerEmail, name: one.buyerName },
  };
  yield* batch([
    unchanged("payments_subscriptions", one),
    ...(isNew
      ? [insert("payments", { ...payment, state: "processing" })]
      : [unchanged("payments", payment), update("payments", payment.id, { state: "processing" })]),
    update("payments_subscriptions", one.id, {
      nextPayment: payment.id,
      nextAt: now + untilAnswered,
    }),
    yield* actAt("subscription", one.id, now + untilAnswered),
    insert("payments_attempts", {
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
      state: "asked",
      theirs: null,
      reference: null,
      reason: null,
      expiresAt: null,
      lookAt: now,
      looks: 0,
      createdAt: now,
      paidAt: null,
    }),
    yield* actAt("attempt", id),
    tell(about, `Pakshi asked for the money with ${method.label}.`),
  ]);
  yield* settle(id);
});

/** The unused time of an older plan covers all of it. */
const payNothing = Effect.fnUntraced(function* (books: Books, payment: Payment) {
  yield* books.batch(yield* Effect.orDie(deliver(books, payment, null, payment.deal)));
});

const remind = Effect.fnUntraced(function* (books: Books, one: Subscription) {
  const { batch, now, insert, update, unchanged, news, tell } = books;
  const { payment, isNew } = yield* nextPaymentOf(books, one);
  const reminders = afterReminder(one, now);
  const id = yield* nameFor("news", payment.id, "to_pay", reminders);
  const about = { payment: payment.id, subscription: one.id };
  yield* batch([
    unchanged("payments_subscriptions", one),
    ...(isNew
      ? [insert("payments", payment)]
      : [unchanged("payments", payment), update("payments", payment.id, { state: "open" })]),
    ...(yield* saveSubscription(books, one, { nextPayment: payment.id, reminders })),
    news(id, "to_pay", about, { first: reminders === 1 }),
    yield* actAt("news", id),
    tell(about, "The buyer got a link to pay for the next period."),
  ]);
});

/** The time of the older plans is over, and this one takes their place. */
const start = Effect.fnUntraced(function* (books: Books, one: Subscription) {
  const { batch, now, unchanged, subscriptions, sql, tell } = books;
  const access = yield* Access;
  const olds = yield* subscriptions(sql`replaced_by = ${one.id} AND state = 'active'`);
  const statements: Statement<object>[] = [
    unchanged("payments_subscriptions", one),
    ...(yield* saveSubscription(books, one, { state: "active" })),
    tell({ subscription: one.id }, "It took the place of the older plan."),
  ];
  if (one.accountId !== null && one.opens)
    statements.push(
      ...(yield* (
        access
          .give(reasonFor(one.accountId, one.id), one.opens, periodOf(one))
          // The site no longer has what it opens. Staff see that when the site is deployed.
          .pipe(Effect.catchTag("Refusal", () => Effect.succeed([])))
      )),
    );
  for (const old of olds.filter(({ paidUntil }) => paidUntil <= now))
    statements.push(...(yield* replace(books, old)));
  yield* batch(statements);
});

/** The time of a plan is over, and another one has its place. No event says that it ended. */
export const replace = Effect.fnUntraced(function* (books: Books, one: Subscription) {
  const access = yield* Access;
  return [
    books.unchanged("payments_subscriptions", one),
    ...(yield* saveSubscription(books, one, { state: "replaced", endedAt: books.now })),
    ...(one.accountId !== null && one.opens
      ? yield* access.end(reasonFor(one.accountId, one.id), "not_renewed")
      : []),
  ];
});

const end = Effect.fnUntraced(function* (books: Books, one: Subscription) {
  const { batch, now } = books;
  const payment = one.nextPayment === null ? null : yield* books.payment(one.nextPayment);
  // The bank may still say yes, so nothing ends before it has answered.
  if (payment?.state === "processing") return yield* postpone(books, one, now + untilAnswered);
  if (one.replacedBy !== null) {
    const next = yield* books.subscription(one.replacedBy);
    // One batch ends this one and starts the next, so that nobody is without access in between.
    if (next?.state === "waiting" && next.startsAt <= now) return yield* start(books, next);
    return yield* batch(yield* replace(books, one));
  }
  const because = one.renews ? "payment_failed" : "not_renewed";
  yield* batch(yield* endNow(books, one, because));
  const over = yield* books.subscription(one.id);
  if (over) yield* finish(yield* Books, over);
});
