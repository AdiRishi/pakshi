import { newSecret } from "@repo/definition";
import * as Effect from "effect/Effect";

import type { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import { recordOf, type Payment, type Subscription } from "../books/rows.ts";
import { endOf, next } from "../rules/periods.ts";
import { graceDays } from "../rules/renewals.ts";

const day = 86_400_000;

/** The payment for the period that comes next. Its name says which one, also after a restore. */
export const nextPaymentOf = Effect.fnUntraced(function* (books: Books, one: Subscription) {
  const id =
    one.nextPayment ?? (yield* nameFor("payment", one.id, one.countedFrom, one.periods + 1));
  // It is closed if the buyer stopped the plan and then changed their mind.
  const known = yield* books.payment(id);
  if (known) return { payment: known, isNew: false };
  const calendar = { from: one.countedFrom, periods: one.periods };
  // Pakshi didn't run for so long that they had nothing from it, so they don't pay for that time.
  const wasAway = one.failures === 0 && books.now > one.paidUntil + graceDays * day;
  const coming = wasAway ? { from: books.now, periods: 1 } : next(calendar);
  const record = recordOf(one);
  const payment: Payment = {
    id,
    purchase: null,
    extension: one.extension,
    secret: newSecret(20),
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
      due: one.price,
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
