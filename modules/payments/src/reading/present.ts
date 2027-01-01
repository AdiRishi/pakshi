import { wireDate, wireMoney } from "@repo/definition/wire";
import { isOneOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { recordFor, recordOf, type Payment, type Subscription } from "../books/rows.ts";
import type * as Contract from "../contract/index.ts";
import { eachProviderOnce, Providers } from "../providers.ts";
import { shownRenewal } from "../renewing/calendar.ts";
import { isGivenBack } from "../rules/money.ts";
import type { RecordName } from "../rules/taking-over.ts";
import { manageUrl } from "../starting/addresses.ts";
import { paymentLinks } from "./links.ts";
import { type RefundProgress, refundsFor } from "./refunds.ts";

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

export const presentSubscription = Effect.fnUntraced(function* (one: Subscription) {
  const links = yield* paymentLinks([{ record: recordOf(one), opens: one.opens }]);
  const renewal = yield* shownRenewal(one);
  return {
    id: one.id,
    title: one.title,
    amount: wireMoney(one.price, one.currency),
    opens: links.opens(one.opens),
    for: oneRecord(links.record(recordOf(one))),
    every: one.every,
    paidUntil: wireDate(new Date(one.paidUntil)),
    pausedUntil: one.pausedUntil === null ? null : wireDate(new Date(one.pausedUntil)),
    renewal: renewal.kind,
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
  const found = ids.size ? yield* subscriptions.find(isOneOf(sql, "id", [...ids])) : [];
  const shown = yield* Effect.forEach(found, presentSubscription).pipe(
    Effect.provideServiceEffect(Providers, eachProviderOnce),
  );
  return new Map(shown.map((one) => [one.id, one]));
});

const describePayments = Effect.fnUntraced(function* (
  payments: readonly Payment[],
  progress?: typeof RefundProgress.Type,
) {
  const plans = yield* readPlans(payments);
  const links = yield* paymentLinks(
    payments.map((one) => ({ record: recordFor(one), opens: one.opens })),
  );
  const totals = progress ? () => progress : yield* refundsFor(payments);
  return (payment: Payment) => describe(payment, plans, links, totals(payment));
});

export const presentPayments = (payments: readonly Payment[]) =>
  Effect.map(describePayments(payments), (show) => payments.map(show));
export const presentPayment = (payment: Payment, progress?: typeof RefundProgress.Type) =>
  Effect.map(describePayments([payment], progress), (show) => show(payment));

function soldBy({ extension, goods, bill }: Payment): Contract.Payment["source"] {
  if (extension !== null) return `extension:${extension}`;
  if (goods !== null) return "shop";
  return bill !== null ? "staff" : "site";
}

function describe(
  payment: Payment,
  plans: ReadonlyMap<string, Contract.Subscription>,
  links: Effect.Success<ReturnType<typeof paymentLinks>>,
  { confirmed, goingBack, disputed }: typeof RefundProgress.Type,
) {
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
    confirmed: wireMoney(confirmed, currency),
    goingBack: wireMoney(goingBack, currency),
    disputed: wireMoney(disputed, currency),
    paidAt: paidAt === null ? null : wireDate(new Date(paidAt)),
    buyer: buyerOfRow(payment),
    accountId,
    opens: links.opens(opens),
    once,
    for: oneRecord(links.record(recordFor(payment))),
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
  confirmed,
  goingBack,
  disputed,
  paidAt,
}: Contract.Payment) => ({
  id,
  title,
  amount,
  status,
  refunded,
  confirmed,
  goingBack,
  disputed,
  paidAt,
  buyer: null,
});
