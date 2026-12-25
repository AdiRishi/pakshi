import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import type { Payment } from "../books/rows.ts";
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
  return { total, change };
});
