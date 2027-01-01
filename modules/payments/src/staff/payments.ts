import { isCurrencyCode, readAmount } from "@repo/definition/numbers";
import { exact } from "@repo/definition/numbers/server";
import { write } from "@repo/definition/texts";
import { wireMoney } from "@repo/definition/wire";
import { chooseIn, inOrderOf, pageOfIds } from "@repo/fields";
import type { InputOf } from "@repo/module/contract";
import { Call, isOneOf, staffReader, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { silentPayments } from "../books/may-be-paid.ts";
import { moneyOf } from "../books/money-of.ts";
import { markedByHand } from "../books/names.ts";
import { sharesOrder } from "../books/order.ts";
import { recordFor, type Refund } from "../books/rows.ts";
import type { money, PaymentsAsked } from "../contract/staff.ts";
import { providerTitle } from "../providers.ts";
import { paymentLinks } from "../reading/links.ts";
import { approvalsOf } from "../refunding/approval.ts";
import { transfersOf } from "../refunding/transfers.ts";
import { wayOf } from "../rules/by-hand.ts";
import { retainedAmount, totalOf } from "../rules/money.ts";
import { sayCause } from "../sentences.ts";
import { forStaff } from "../texts/staff/index.ts";
import { alertsAbout } from "./alerts.ts";
import { agreedTo, attemptLines, periodPaid, settledOf, titleOf } from "./evidence.ts";
import { accountOfBuyer, contains, isBill, paymentLines, storyOf } from "./lines.ts";
import { paymentsTable } from "./lists.ts";

export const missing = () => staffRefusal("not_found", forStaff.said("gone"));
export const paymentOf = Effect.fnUntraced(function* (id: string) {
  return (yield* (yield* Books).payments.one(id)) ?? (yield* missing());
});

/** Finds "£12.50" in each currency of the site, and "12,50 EUR" only in euros. */
const costs = Effect.fnUntraced(function* (typed: string) {
  const { sql } = yield* Books;
  const { payments } = (yield* Call).release.definition;
  const { locale } = yield* staffReader;
  const number = typed.replaceAll(/\p{Sc}|\p{L}/gu, "").trim();
  const named = (typed.toUpperCase().match(/\p{L}+/gu) ?? []).filter(isCurrencyCode);
  const currencies = named.length ? named : Object.keys(payments?.currencies ?? {});
  return currencies.flatMap((currency) => {
    const read = readAmount(number, { source: "localized", locale, currency });
    return read.state === "valid" ? [sql`(currency = ${currency} AND amount = ${read.units})`] : [];
  });
});

const matching = Effect.fnUntraced(function* (search: string | null) {
  const { sql } = yield* Books;
  const typed = (search ?? "").trim();
  if (typed === "") return sql`1`;
  return sql.or([
    sql`id = ${typed}`,
    ...(yield* contains(typed, ["title", "buyer_name", "buyer_email"])),
    ...(yield* costs(typed)),
  ]);
});

/** All of them, for whoever chooses many. */
export const choosePayments = Effect.fnUntraced(function* (asked: typeof PaymentsAsked.Type) {
  const { sql } = yield* Books;
  // Each of them but the first has an index, so these are the words of that index.
  const shown = {
    all: sql`1`,
    unresolved: sql`id IN (${yield* silentPayments}
      UNION ALL SELECT payment_id FROM payments_attempts
        WHERE look_at IS NOT NULL AND state = 'processing' AND payment_id IS NOT NULL
      UNION ALL SELECT payment_id FROM payments_attention
        WHERE solved_at IS NULL AND payment_id IS NOT NULL)`,
    bills: yield* isBill,
    failed: sql`failed_at IS NOT NULL`,
    refunded: sql`refunded > 0`,
    disputed: sql`id IN (SELECT source FROM payments_refunds WHERE kind = 'dispute')`,
  };
  const wanted = sql`${shown[asked.show]} AND ${yield* matching(asked.search)}`;
  return yield* chooseIn(paymentsTable, wanted, asked);
});

export const searchPayments = Effect.fnUntraced(function* (
  asked: InputOf<typeof money, "payments">,
) {
  const { sql, payments } = yield* Books;
  const { search, show, where = {} } = asked;
  const chosen = yield* choosePayments(asked);
  const { ids, nextCursor, total, seen } = yield* pageOfIds(chosen, [show, search, where], asked);
  const rows = inOrderOf(ids, yield* payments.find(isOneOf(sql, "id", ids)));
  return { items: yield* paymentLines(rows), nextCursor, total, seen };
});

const isWon = ({ cause }: Refund) => cause._tag === "dispute" && cause.decided === "won";

export const showPayment = Effect.fnUntraced(function* ({ id }: InputOf<typeof money, "payment">) {
  const { sql, payments, attempts, refunds: allRefunds, holdings } = yield* Books;
  const payment = yield* payments.one(id);
  if (!payment) return yield* missing();
  const { currency, credit, creates, opens, metadata, paidBy } = payment;
  const [line] = yield* paymentLines([payment]);
  if (!line) return yield* missing();
  const theirs = yield* staffReader;
  const left = (yield* holdings.of([id])).get(id) ?? [];
  const tried = yield* attempts.find(sql`payment_id = ${id}`);
  const attempt = tried.find((one) => one.id === paidBy) ?? null;
  const byHand = attempt && wayOf(attempt);
  const accepted = attempt ?? tried.findLast(({ payer }) => payer !== null);
  const refunds = yield* allRefunds.find(
    sql`(source = ${id} OR payment_id = ${id})
      AND (state <> 'done' OR counts_at IS NOT NULL)`,
  );
  const { approvals, byRequest } = yield* approvalsOf(payment);
  const sentWith = new Map(
    (yield* attempts.find(
      isOneOf(
        sql,
        "id",
        refunds.map(({ attemptId }) => attemptId),
      ),
    )).map((one) => [one.id, one]),
  );
  const links = yield* paymentLinks([{ record: recordFor(payment), opens }], creates);
  const record = links.record(recordFor(payment));
  const paid = record
    ? yield* payments.find(sql`state IN ('processing', 'paid') AND refunded < amount
        AND id <> ${id} AND ${moneyOf(sql, record)}`)
    : [];
  const split = yield* sharesOrder(payment);
  return {
    ...line,
    accountId: yield* accountOfBuyer(payment),
    startedAt: payment.createdAt,
    paidAt: payment.paidAt,
    retained: wireMoney(
      payment.state === "paid" && !payment.mistaken
        ? retainedAmount(payment.amount, payment.refunded, line.goingBack.$money[0])
        : 0,
      currency,
    ),
    period: periodPaid(payment, attempt),
    agreed: accepted ? yield* agreedTo(payment, accepted) : null,
    attempts: yield* attemptLines(tried),
    settled: yield* settledOf(tried),
    left: wireMoney(totalOf(left), currency),
    credit: wireMoney(credit, currency),
    creates: creates.filter(links.visible),
    for: record,
    order: payment.goods,
    opens: links.opens(opens),
    metadata,
    provider: attempt && !byHand ? yield* providerTitle(attempt.provider) : null,
    reference: attempt?.reference ?? null,
    byHand,
    isOwnBill: payment.bill !== null && !split,
    sharesOrder: split,
    instead: payment.instead,
    besides: paid.map((one) => ({
      id: one.id,
      buyer: { name: one.buyerName, email: one.buyerEmail },
      amount: wireMoney(exact(one.amount).minus(one.refunded).units, one.currency),
    })),
    approvals: approvals.map(({ cause, ...one }) => ({
      ...one,
      why: write(sayCause(cause), theirs),
    })),
    transfers: yield* transfersOf(id),
    refunds: yield* Effect.forEach(
      refunds,
      Effect.fnUntraced(function* (one) {
        const source = sentWith.get(one.attemptId);
        const provider = source && !(yield* markedByHand(one)) ? yield* titleOf(source) : null;
        const other = one.source === id ? one.paymentId : one.source;
        return {
          id: one.id,
          approval: byRequest.get(one.request) ?? null,
          amount: wireMoney(one.amount, one.currency),
          state: isWon(one) ? ("won" as const) : one.state,
          why: write(sayCause(one.cause), theirs),
          at: one.createdAt,
          doneAt: one.doneAt,
          provider,
          reference: provider === null ? null : one.name,
          other: other === id ? null : other,
        };
      }),
    ),
    alerts: yield* alertsAbout(sql`a.payment_id = ${id}`),
    story: yield* storyOf(sql`payment_id = ${id}`),
  };
});
