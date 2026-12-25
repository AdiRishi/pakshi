import { wireDate, wireMoney } from "@repo/definition";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { recordFor, recordOf, type Payment, type Subscription } from "../books/rows.ts";
import type * as Contract from "../contract/index.ts";
import { eachProviderOnce, Providers } from "../providers.ts";
import { hoursToCharge } from "../renewing/calendar.ts";
import type { RecordName } from "../rules/taking-over.ts";
import { manageUrl } from "../starting/addresses.ts";

const oneRecord = (record: RecordName | null) => record && { [record.collection]: record.id };

/** A payment in one word, for the site. */
export function statusOf(payment: Payment): Contract.Payment["status"] {
  const { state, amount, refunded, failedAt, cancelledAt } = payment;
  switch (state) {
    case "paid": {
      const isBack = amount > 0 ? refunded >= amount : cancelledAt !== null;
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
  const hours = yield* hoursToCharge(one).pipe(Effect.orElseSucceed(() => null));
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

/** Reads the subscriptions of these payments, for `describe`. */
const readPlans = Effect.fnUntraced(function* (payments: readonly Payment[]) {
  const { sql, subscriptions } = yield* Books;
  const ids = new Set(payments.flatMap(({ subscriptionId }) => subscriptionId ?? []));
  const found = ids.size
    ? yield* subscriptions.find(
        sql`id IN (SELECT value FROM json_each(${JSON.stringify([...ids])}))`,
      )
    : [];
  const shown = yield* Effect.forEach(found, presentSubscription).pipe(
    Effect.provideServiceEffect(Providers, eachProviderOnce),
  );
  return new Map(shown.map((one) => [one.id, one]));
});

export const presentPayments = (payments: readonly Payment[]) =>
  Effect.map(readPlans(payments), (plans) => payments.map((payment) => describe(payment, plans)));
export const presentPayment = (payment: Payment) =>
  Effect.map(readPlans([payment]), (plans) => describe(payment, plans));

function describe(payment: Payment, plans: ReadonlyMap<string, Contract.Subscription>) {
  const { id, title, amount, currency, refunded, paidAt, accountId, opens, once } = payment;
  const { metadata, subscriptionId, renewal } = payment;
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
    subscription: plans.get(subscriptionId ?? "") ?? null,
    renewal,
  } satisfies Contract.Payment;
}
