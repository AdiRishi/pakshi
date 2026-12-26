import { wireDate, wireMoney } from "@repo/definition/wire";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { recordFor, recordOf, type Payment, type Subscription } from "../books/rows.ts";
import type * as Contract from "../contract/index.ts";
import { eachProviderOnce, Providers } from "../providers.ts";
import { hoursToCharge } from "../renewing/calendar.ts";
import { isGivenBack } from "../rules/money.ts";
import { isPaidUp } from "../rules/renewals.ts";
import type { RecordName } from "../rules/taking-over.ts";
import { manageUrl } from "../starting/addresses.ts";

const oneRecord = (record: RecordName | null) => record && { [record.collection]: record.id };

/** A payment in one word, for the site. */
function statusOf(payment: Payment): Contract.Payment["status"] {
  const { state, failedAt } = payment;
  switch (state) {
    case "paid":
      return isGivenBack(payment) ? "refunded" : "paid";
    case "processing":
      return "processing";
    case "closed":
      return "failed";
    default:
      return failedAt === null ? "unpaid" : "failed";
  }
}

function renewalOf(one: Subscription, isAutomatic: boolean): Contract.Subscription["renewal"] {
  if (isPaidUp(one)) return "paid";
  if (!one.renews) return "off";
  return isAutomatic ? "automatic" : "by_link";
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
    pausedUntil: one.pausedUntil === null ? null : wireDate(new Date(one.pausedUntil)),
    renewal: renewalOf(one, hours !== null),
    parts: one.times === null ? null : { paid: one.timesPaid, of: one.times },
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

function soldBy({ extension, goods, bill }: Payment): Contract.Payment["source"] {
  if (extension !== null) return `extension:${extension}`;
  if (goods !== null) return "shop";
  return bill !== null ? "staff" : "site";
}

function describe(payment: Payment, plans: ReadonlyMap<string, Contract.Subscription>) {
  const { id, title, amount, currency, refunded, paidAt, accountId, opens, once } = payment;
  const { metadata, subscriptionId, renewal } = payment;
  const status = statusOf(payment);
  return {
    id,
    source: soldBy(payment),
    orderId: payment.goods,
    title,
    amount: wireMoney(amount, currency),
    status,
    refunded: refunded > 0 || status === "refunded" ? wireMoney(refunded, currency) : null,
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

/** What somebody sees of a payment if the buyer and whoever paid are two people, and they are one of them. */
export const asPaidByAnother = ({
  id,
  title,
  amount,
  status,
  refunded,
  paidAt,
}: Contract.Payment) => ({ id, title, amount, status, refunded, paidAt, buyer: null });
