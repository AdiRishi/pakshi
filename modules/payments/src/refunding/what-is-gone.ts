import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { together, type Change } from "../books/change.ts";
import { nameFor } from "../books/names.ts";
import { newRefund, type Payment, type Refund } from "../books/rows.ts";
import { doAt, sendRefundJob } from "../jobs.ts";
import { planTaken } from "../rules/returns.ts";

const sumOf = (parts: readonly { readonly amount: number }[]) =>
  parts.reduce((sum, { amount }) => sum + amount, 0);

/** Takes money that is gone from the payments that have it. `total` is less if they have less. */
export const takeOut = Effect.fnUntraced(function* (payment: Payment, amount: number) {
  const { sql, payments, changedIf } = yield* Books;
  const holders = yield* sql<{ payment: string; amount: number }>`
    SELECT payment_id AS payment, amount FROM payments_holdings
    WHERE source = ${payment.id} AND amount > 0 ORDER BY payment_id`;
  const took = planTaken(payment.id, holders, amount);
  const total = sumOf(took);
  const change = together(
    payments.unchanged(payment),
    took.map((one) => ({
      checks: [
        changedIf(sql`SELECT 1 FROM payments_holdings WHERE payment_id = ${one.payment}
          AND source = ${payment.id} AND amount < ${one.amount}`),
      ],
      writes: [
        sql<object>`UPDATE payments_holdings SET amount = amount - ${one.amount}
          WHERE payment_id = ${one.payment} AND source = ${payment.id}`,
      ],
    })),
    payments.update(payment.id, { refunded: payment.refunded + total }),
  );
  return { took: took.map((one) => ({ ...one, refund: null })), total, change };
});

/** Another refund for a part of this one, whose number is `count` among those of its payment. */
export const owedAgain = Effect.fnUntraced(function* (
  before: Refund,
  amount: number,
  count: number,
) {
  const now = yield* Clock.currentTimeMillis;
  const { request, paymentId, source, attemptId, currency, kind, cause, target } = before;
  const id = yield* nameFor("refund", attemptId, count);
  const what = { request, paymentId, source, attemptId, currency, kind, cause, target };
  return newRefund({ ...what, id, amount, lookAt: now, createdAt: now });
});

/**
 * The owner has this money again. A payment that had it gets it back. If it stood for a refund of
 * ours, the buyer has nothing from that any more, so a new one goes out. `kept` is what stays.
 */
export const putBack = Effect.fnUntraced(function* (payment: Payment, { took, attemptId }: Refund) {
  const { sql, payments, refunds, note } = yield* Books;
  const own = took.filter(({ refund }) => refund === null);
  const kept = sumOf(own);
  const all = yield* refunds.find(sql`attempt_id = ${attemptId}`);
  const again: Change[] = [];
  for (const { refund, amount } of took) {
    const before = all.find(({ id }) => id === refund);
    if (!before) continue;
    const row = yield* owedAgain(before, amount, all.length + again.length);
    const owed = {
      _tag: "owed_again",
      amount: { minorUnits: amount, currency: row.currency },
    } as const;
    again.push(
      together(
        refunds.insert(row),
        yield* doAt(sendRefundJob, row.id),
        yield* note({ payment: payment.id }, owed),
      ),
    );
  }
  return {
    kept,
    change: together(
      payments.change(payment, { refunded: payment.refunded - kept }),
      own.map(
        (one) => sql`INSERT INTO payments_holdings (payment_id, source, amount)
          VALUES (${one.payment}, ${payment.id}, ${one.amount})
          ON CONFLICT (payment_id, source) DO UPDATE SET amount = amount + excluded.amount`,
      ),
      again,
    ),
  };
});
