import { wireDate, wireMoney } from "@repo/definition";
import * as Effect from "effect/Effect";

import type { Books } from "../books/books.ts";
import { recordFor, recordOf, type Payment, type Subscription } from "../books/rows.ts";
import type * as Contract from "../contract/index.ts";
import { hoursToCharge } from "../renewing/calendar.ts";
import type { RecordName } from "../rules/plans.ts";
import { manageUrl } from "../starting/addresses.ts";

const oneRecord = (record: RecordName | null) => record && { [record.collection]: record.id };

/** A payment in one word, for the site. */
export function statusOf(payment: Payment): Contract.Payment["status"] {
  const { state, amount, refunded, failedAt, closedBecause } = payment;
  switch (state) {
    case "paid": {
      const isBack = amount > 0 ? refunded >= amount : closedBecause === "refunded";
      return isBack ? "refunded" : "paid";
    }
    case "processing":
      return "processing";
    case "closed":
      return "failed";
    default:
      return failedAt === null ? "unpaid" : "failed";
  }
}

export const presentSubscription = Effect.fnUntraced(function* (one: Subscription) {
  const hours = yield* hoursToCharge(one).pipe(Effect.catch(() => Effect.succeed(null)));
  return {
    id: one.id,
    title: one.title,
    amount: wireMoney(one.price, one.currency),
    opens: one.opens,
    for: oneRecord(recordOf(one)),
    every: one.every,
    paidUntil: wireDate(new Date(one.paidUntil)),
    renewal: !one.renews ? "off" : hours === null ? "by_link" : "automatic",
    lastPaymentFailed: one.failedAt !== null,
    manageUrl: yield* manageUrl(one),
  } satisfies Contract.Subscription;
});

export const buyerOfRow = ({
  buyerName: name,
  buyerEmail,
}: Pick<Payment, "buyerName" | "buyerEmail">) => ({
  name,
  email: buyerEmail ?? "",
});

export const presentPayment = Effect.fnUntraced(function* (books: Books, payment: Payment) {
  const { id, title, amount, currency, refunded, paidAt, accountId, opens, once } = payment;
  const { metadata, subscriptionId, renewal } = payment;
  const one = subscriptionId === null ? null : yield* books.subscription(subscriptionId);
  return {
    id,
    title,
    amount: wireMoney(amount, currency),
    status: statusOf(payment),
    refunded: refunded > 0 ? wireMoney(refunded, currency) : null,
    paidAt: paidAt === null ? null : wireDate(new Date(paidAt)),
    buyer: buyerOfRow(payment),
    accountId,
    opens,
    once,
    for: oneRecord(recordFor(payment)),
    metadata,
    subscription: one && (yield* presentSubscription(one)),
    renewal,
  } satisfies Contract.Payment;
});
