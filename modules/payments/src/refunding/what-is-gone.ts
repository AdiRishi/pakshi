import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import type { Payment, Refund } from "../books/rows.ts";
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
  return { took, total, change };
});

/** The owner has this money again, so each payment has what was its own. `kept` is all of it. */
export const putBack = Effect.fnUntraced(function* (payment: Payment, { took }: Refund) {
  const { sql, payments } = yield* Books;
  const kept = sumOf(took);
  return {
    kept,
    change: together(
      payments.change(payment, { refunded: payment.refunded - kept }),
      took.map(
        (one) => sql`INSERT INTO payments_holdings (payment_id, source, amount)
          VALUES (${one.payment}, ${payment.id}, ${one.amount})
          ON CONFLICT (payment_id, source) DO UPDATE SET amount = amount + excluded.amount`,
      ),
    ),
  };
});
