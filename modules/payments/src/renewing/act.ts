import { Records } from "@repo/data";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { actAt } from "../act.ts";
import { again, Books } from "../books/books.ts";
import { nameFor, newSecret } from "../books/names.ts";
import { recordOf, type Payment, type Subscription } from "../books/rows.ts";
import { Access } from "../neighbours/access.ts";
import type { Charge } from "../provider/index.ts";
import { Providers } from "../providers.ts";
import { endOf, next } from "../rules/periods.ts";
import { afterReminder, graceDays } from "../rules/renewals.ts";
import { deliver } from "../settling/arrive.ts";
import { closeNextPayment, reasonFor, saveSubscription } from "../settling/plan.ts";
import { close, settle } from "../settling/settle.ts";
import { hoursToCharge, periodOf, stepOf } from "./calendar.ts";

const hour = 3_600_000;
const day = 24 * hour;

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

/** The payment for the period that comes next. Its name says which one, also after a restore. */
const nextPaymentOf = Effect.fnUntraced(function* (books: Books, one: Subscription) {
  if (one.nextPayment !== null) {
    const known = yield* books.payment(one.nextPayment);
    if (known) return { payment: known, isNew: false };
  }
  const calendar = { from: one.countedFrom, periods: one.periods };
  // Pakshi didn't run for so long that they had nothing from it, so they don't pay for that time.
  const wasAway = one.failures === 0 && books.now > one.paidUntil + graceDays * day;
  const coming = wasAway ? { from: books.now, periods: 1 } : next(calendar);
  const record = recordOf(one);
  const payment: Payment = {
    id: yield* nameFor("payment", one.id, one.countedFrom, one.periods + 1),
    purchase: null,
    extension: one.extension,
    secret: newSecret(),
    title: one.title,
    price: one.price,
    amount: one.price,
    currency: one.currency,
    credit: 0,
    terms: 0,
    refunded: 0,
    creates: [],
    heldUntil: null,
    opens: one.opens,
    opensUntil: null,
    every: one.every,
    forCollection: record?.collection ?? null,
    forId: record?.id ?? null,
    once: null,
    buyerName: one.buyerName,
    buyerEmail: one.buyerEmail,
    accountId: one.accountId,
    guest: one.guest,
    metadata: one.metadata,
    returnTo: one.returnTo,
    cameFrom: "/",
    language: one.language,
    state: "open",
    failedAt: null,
    closedBecause: null,
    subscriptionId: one.id,
    renewal: true,
    deal: {
      starts: wasAway ? books.now : one.paidUntil,
      until: endOf(coming, one.every, books.timeZone),
      calendar: coming,
      waits: false,
      stops: [],
      cancels: [],
    },
    paidBy: null,
    createdAt: books.now,
    paidAt: null,
    version: 0,
  };
  return { payment, isNew: true };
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
      yield* postpone(books, later, now + hour);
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
    update("payments_subscriptions", one.id, { nextPayment: payment.id, nextAt: now + hour }),
    yield* actAt("subscription", one.id, now + hour),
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
  const { batch, now, insert, unchanged, news, tell } = books;
  const { payment, isNew } = yield* nextPaymentOf(books, one);
  const reminders = afterReminder(one, now);
  const id = yield* nameFor("news", payment.id, "to_pay", reminders);
  const about = { payment: payment.id, subscription: one.id };
  yield* batch([
    unchanged("payments_subscriptions", one),
    ...(isNew ? [insert("payments", payment)] : []),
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
const replace = Effect.fnUntraced(function* (books: Books, one: Subscription) {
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
  if (one.replacedBy !== null) return yield* batch(yield* replace(books, one));
  const payment = one.nextPayment === null ? null : yield* books.payment(one.nextPayment);
  // The bank may still say yes, so nothing ends before it has answered.
  if (payment?.state === "processing") return yield* postpone(books, one, now + hour);
  const because = one.renews ? "payment_failed" : "not_renewed";
  yield* batch(yield* endNow(books, one, because));
  const over = yield* books.subscription(one.id);
  if (over) yield* finish(yield* Books, over);
});

/** Marks a subscription as over. `finish` does the rest, now or when the clock finds it. */
export const endNow = Effect.fnUntraced(function* (
  books: Books,
  one: Subscription,
  because: string,
) {
  const { now, unchanged, update } = books;
  return [
    unchanged("payments_subscriptions", one),
    update("payments_subscriptions", one.id, {
      state: "ended",
      endedBecause: because,
      endedAt: now,
      changing: null,
      nextAt: now,
    }),
    yield* actAt("subscription", one.id),
    ...(yield* closeNextPayment(books, one)),
  ];
});

/** Ends the access of a subscription that is over, deletes the record it made, and says so. */
const finish = Effect.fnUntraced(function* (books: Books, one: Subscription) {
  const { batch, unchanged, update, subscriptions, sql, news, tell } = books;
  const access = yield* Access;
  const records = yield* Records;
  const record = recordOf(one);
  const others = record
    ? yield* subscriptions(sql`record_collection = ${record.collection}
        AND record_id = ${record.id} AND state IN ('active', 'waiting')`)
    : [];
  const found = record
    ? yield* records.find(record).pipe(Effect.catchTag("Refusal", () => Effect.succeed(null)))
    : null;
  const goes =
    record && found && !found.isDeleted && one.madeRecord && !others.length
      ? yield* records.goingWith([record]).pipe(Effect.orDie)
      : [];
  // What the site deleted itself is in the event too.
  const removed = found?.isDeleted && record ? [record] : goes;
  const because = one.endedBecause ?? "not_renewed";
  const id = yield* nameFor("news", one.id, "ended");
  yield* batch([
    unchanged("payments_subscriptions", one),
    update("payments_subscriptions", one.id, { nextAt: null }),
    ...(yield* releaseOlder(books, one)),
    ...(one.accountId !== null && one.opens
      ? yield* access.end(reasonFor(one.accountId, one.id), endingOf(because))
      : []),
    ...(goes.length && record ? yield* records.delete([record]).pipe(Effect.orDie) : []),
    news(id, "ended", { subscription: one.id }, { removed: removed.map((name) => ({ ...name })) }),
    yield* actAt("news", id),
    tell({ subscription: one.id }, `It is over (${because}).`),
  ]);
});

const endings = ["refunded", "not_renewed", "payment_failed", "removed"] as const;
const endingOf = (because: string) => endings.find((ending) => ending === because) ?? "removed";

/** Plans that would have ended for this one keep their time, and don't renew. */
const releaseOlder = Effect.fnUntraced(function* (books: Books, one: Subscription) {
  const olds = yield* books.subscriptions(books.sql`replaced_by = ${one.id} AND state = 'active'`);
  const statements: Statement<object>[] = [];
  for (const old of olds)
    statements.push(
      books.unchanged("payments_subscriptions", old),
      ...(yield* saveSubscription(books, old, { replacedBy: null, renews: false })),
    );
  return statements;
});
