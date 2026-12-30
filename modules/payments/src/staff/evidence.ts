import { wireMoney } from "@repo/definition/wire";
import { isOneOf, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import { dealOf, type Attempt, type Payment } from "../books/rows.ts";
import { Alert } from "../books/story.ts";
import { readableAccount } from "../provider-tools/account.ts";
import { providerTitle } from "../providers.ts";
import { wayOf } from "../rules/by-hand.ts";
import { payoutState } from "./payouts.ts";

/** Who has the money, or `null` if staff took it. */
export const titleOf = (attempt: Attempt) =>
  wayOf(attempt) ? Effect.succeed(null) : providerTitle(attempt.provider);

/** What somebody said yes to, from the attempt that they made with it. */
export const agreedTo = Effect.fnUntraced(function* (payment: Payment, attempt: Attempt) {
  if (!attempt.payer || attempt.terms === null) return null;
  const terms = yield* (yield* Books).payments.offered(payment, attempt.terms);
  const agreement = attempt.asked && "lines" in attempt.asked ? attempt.asked.agreement : null;
  const { name, email } = attempt.payer;
  const { title, price, firstPrice, every, currency } = terms;
  return {
    at: attempt.createdAt,
    by: { name, email },
    title,
    price: wireMoney(price, currency),
    firstPrice: firstPrice === null ? null : wireMoney(firstPrice, currency),
    every,
    most: agreement && wireMoney(agreement.most.minorUnits, agreement.most.currency),
  };
});

export const periodPaid = (payment: Payment, attempt: Attempt | null) => {
  const deal = attempt ? dealOf(payment, attempt) : payment.deal;
  return payment.subscriptionId !== null && deal ? { from: deal.starts, until: deal.until } : null;
};

const readMismatches = rowsOf(
  Schema.Struct({
    alert: Schema.fromJsonString(Alert.cases.schedule_mismatch),
    solvedAt: Schema.NullOr(Schema.Int),
  }),
);

export const mismatchesOf = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Books;
  const rows = yield* readMismatches(sql`SELECT alert, solved_at AS solvedAt FROM payments_attention
    WHERE subscription_id = ${id} AND alert ->> '_tag' = 'schedule_mismatch' ORDER BY at, about`);
  return rows.map(({ alert, solvedAt }) => {
    const { schedule, invoice, reference, paidAt, expected, collected } = alert;
    return {
      schedule,
      invoice,
      reference,
      paidAt,
      solvedAt,
      expected: {
        ...expected,
        amount: wireMoney(expected.amount.minorUnits, expected.amount.currency),
      },
      collected: {
        ...collected,
        amount: wireMoney(collected.amount.minorUnits, collected.amount.currency),
      },
    };
  });
});

const readReceipts = rowsOf(
  Schema.Struct({
    attempt: Schema.String,
    reference: Schema.String,
    amount: Schema.Int,
    currency: Schema.String,
    paidAt: Schema.Int,
  }),
);

export const attemptLines = Effect.fnUntraced(function* (attempts: readonly Attempt[]) {
  const { sql } = yield* Books;
  const ids = attempts.map(({ id }) => id);
  const rows =
    yield* readReceipts(sql`SELECT attempt_id AS attempt, reference, amount, currency, paid_at AS paidAt
    FROM payments_receipts WHERE ${isOneOf(sql, "attempt_id", ids)} ORDER BY paid_at, reference`);
  const receipts = Map.groupBy(rows, ({ attempt }) => attempt);
  return yield* Effect.forEach(
    // A card that is only saved has no payment.
    attempts.flatMap((one) => (one.kind === "card" ? [] : [{ ...one, kind: one.kind }])),
    (one) =>
      Effect.map(titleOf(one), (provider) => ({
        id: one.id,
        kind: one.kind,
        state: one.state,
        provider,
        byHand: wayOf(one),
        reference: one.reference,
        amount: wireMoney(one.amount, one.currency),
        receipts: (receipts.get(one.id) ?? []).map(({ amount, currency, reference, paidAt }) => ({
          account: readableAccount(one.account),
          reference,
          amount: wireMoney(amount, currency),
          paidAt,
        })),
        startedAt: one.createdAt,
        endedAt: one.paidAt ?? one.failedAt,
        looksAt: one.lookAt,
        silentSince: one.silentSince,
        until: one.state === "late" ? one.expiresAt : null,
      })),
  );
});

const readTransfers = rowsOf(
  Schema.Struct({
    reference: Schema.String,
    approval: Schema.String,
    refund: Schema.String,
    payment: Schema.String,
    source: Schema.String,
    attempt: Schema.String,
    amount: Schema.Int,
    currency: Schema.String,
    at: Schema.Int,
  }),
);

export const transfersOf = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Books;
  const rows = yield* readTransfers(sql`
    SELECT t.reference, q.approval, t.refund, r.payment_id AS payment, r.source,
      r.attempt_id AS attempt, t.amount, t.currency, t.at
    FROM payments_refunds r JOIN payments_refund_requests q ON q.id = r.request
    JOIN payments_refund_transfers t ON t.refund = r.id
    WHERE r.payment_id = ${id} OR r.source = ${id}
    ORDER BY t.at, t.rowid`);
  return rows.map(({ amount, currency, ...one }) => ({
    ...one,
    amount: wireMoney(amount, currency),
  }));
});

const readSettled = rowsOf(
  Schema.Struct({
    id: Schema.String,
    kind: Schema.Literals(["payment", "back"]),
    amount: Schema.Int,
    fee: Schema.Int,
    currency: Schema.String,
    payout: Schema.String,
    reference: Schema.String,
    at: Schema.Int,
    failedAt: Schema.NullOr(Schema.Int),
    checked: Schema.NullOr(Schema.Literals(["arrived", "missing"])),
  }),
);

/** What was paid out of the money that these brought, and what was taken off for refunds. */
export const settledOf = Effect.fnUntraced(function* (attempts: readonly Attempt[]) {
  const { sql } = yield* Books;
  const ids = attempts.map(({ id }) => id);
  const rows = yield* readSettled(sql`SELECT s.id, s.kind, s.amount, s.fee, s.currency, s.payout,
      p.reference, p.paid_out_at AS at, p.failed_at AS failedAt, p.checked
    FROM payments_attempts a JOIN payments_settled s ON s.payment = a.reference
        AND s.provider = a.provider AND s.account = a.account
      JOIN payments_payouts p ON p.id = s.payout
    WHERE ${isOneOf(sql, "a.id", ids)} AND a.state = 'paid' ORDER BY at, s.id`);
  return rows.map(({ amount, fee, currency, checked, ...row }) => ({
    ...row,
    amount: wireMoney(amount, currency),
    fee: wireMoney(fee, currency),
    state: payoutState({ failedAt: row.failedAt, checked }),
  }));
});
