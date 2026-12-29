import type { InputOf } from "@repo/module/contract";
import { isOneOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { mayBePaid } from "../books/may-be-paid.ts";
import type { Payment } from "../books/rows.ts";
import type { OrderPayment, orderMoney } from "../contract/orders.ts";
import { isTestAccount } from "../provider-tools/account.ts";
import { wayOf } from "../rules/by-hand.ts";
import { refundAmounts, takenOutside } from "../rules/money.ts";
import { payUrl } from "../starting/addresses.ts";

const payable = Effect.fnUntraced(function* (found: readonly Payment[]) {
  const open = found.filter(({ state }) => state === "open");
  const perhapsPaid = yield* mayBePaid(open.map(({ id }) => id));
  return open.filter(({ id }) => !perhapsPaid.has(id));
});

/** Current order payment links, without reading every attempt and refund for each order. */
export const orderPaymentLinks = Effect.fnUntraced(function* (ids: readonly string[]) {
  const { sql, payments } = yield* Books;
  const found = yield* payments.find(sql`goods IS NOT NULL AND ${isOneOf(sql, "id", ids)}`);
  const links = new Map((yield* payable(found)).map((payment) => [payment.id, payUrl(payment)]));
  return new Map(
    found.map(({ id, goods, state, amount, heldUntil }) => [
      id,
      { order: goods, state, amount, until: heldUntil, url: links.get(id) ?? null },
    ]),
  );
});

export const paymentsOfOrder = Effect.fnUntraced(function* ({
  order,
}: InputOf<typeof orderMoney, "of">) {
  const grouped = yield* paymentsByOrder([order]);
  return grouped.get(order) ?? [];
});

export const paymentsByOrder = Effect.fnUntraced(function* (orders: readonly string[]) {
  const { sql, payments, attempts, refunds } = yield* Books;
  const found = yield* payments.find(isOneOf(sql, "goods", orders));
  const paidBy = found.flatMap((payment) => payment.paidBy ?? []);
  const paidWith = yield* attempts.find(isOneOf(sql, "id", paidBy));
  // Money that came a second time isn't in the payment, and what went back of that isn't either.
  const back = yield* refunds.find(isOneOf(sql, "attempt_id", paidBy));
  const toPay = yield* payable(found);
  const tried = yield* attempts.find(
    isOneOf(
      sql,
      "payment_id",
      toPay.map(({ id }) => id),
    ),
  );
  const urls = new Map(
    yield* Effect.forEach(toPay, (one) => Effect.map(payUrl(one), (url) => [one.id, url] as const)),
  );
  const attemptsById = new Map(paidWith.map((one) => [one.id, one]));
  const backByAttempt = Map.groupBy(back, (one) => one.attemptId);
  const triedByPayment = Map.groupBy(tried, (one) => one.paymentId);
  const grouped = new Map<string, OrderPayment[]>();
  for (const payment of found) {
    const { id, title, amount, currency, state, paidAt, refunded } = payment;
    // Only a plan waits, and nobody buys an order with one.
    if (state === "waiting" || payment.goods === null) continue;
    const attempt = payment.paidBy === null ? undefined : attemptsById.get(payment.paidBy);
    const own = payment.paidBy === null ? [] : (backByAttempt.get(payment.paidBy) ?? []);
    const outside = own.filter(({ kind }) => kind === "dispute" || kind === "dashboard");
    const ownPayments = grouped.get(payment.goods) ?? [];
    ownPayments.push({
      id,
      once: payment.once,
      attempt: payment.paidBy,
      declined:
        triedByPayment.get(id)?.findLast((one) => one.terms === payment.terms)?.declined ?? false,
      title,
      amount,
      currency,
      state,
      url: urls.get(id) ?? null,
      until: payment.bill && !payment.dueOn ? null : payment.heldUntil,
      way: attempt ? wayOf(attempt) : null,
      paidAt,
      isTest: attempt?.account ? isTestAccount(attempt.account) : false,
      refunded,
      ...refundAmounts(own),
      takenOutside: takenOutside(outside),
      isCancelled: payment.cancelledAt !== null && payment.instead === null,
      isMistaken: payment.mistaken,
    });
    grouped.set(payment.goods, ownPayments);
  }
  return grouped;
});
