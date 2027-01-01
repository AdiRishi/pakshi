import { wireMoney } from "@repo/definition/wire";
import { rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "../books/books.ts";
import { announce } from "../receipts/announce.ts";
import { totalOf } from "../rules/money.ts";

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

/** A dashboard refund can cover part of an approval, several approvals or no approval at all. */
const dashboardParts = Effect.fnUntraced(function* (id: string, reference?: string) {
  const { sql } = yield* Books;
  const where =
    reference === undefined
      ? sql`d.source = ${id} OR (d.attempt_id IN (
        SELECT attempt_id FROM payments_refunds WHERE payment_id = ${id}
      ) AND r.payment_id = ${id})`
      : sql`d.source = ${id} AND d.name = ${reference}`;
  return yield* readTransfers(sql`
    SELECT d.name AS reference, q.approval, r.id AS refund, r.payment_id AS payment, r.source,
      r.attempt_id AS attempt, part.value ->> 'amount' AS amount, d.currency, d.done_at AS at
    FROM payments_refunds d JOIN json_each(d.took) part
    JOIN payments_refunds r ON r.id = part.value ->> 'refund'
    JOIN payments_refund_requests q ON q.id = r.request
    WHERE (${where}) AND d.kind = 'dashboard'
      AND NOT EXISTS (SELECT 1 FROM payments_attention a WHERE a.solved_at IS NULL
        AND a.payment_id = d.source AND a.alert ->> '_tag' = 'which_refund'
        AND a.alert ->> 'taken' = d.name)
    ORDER BY d.rowid, part.key`);
});

export const confirmDashboard = Effect.fnUntraced(function* (payment: string, reference: string) {
  const parts = yield* dashboardParts(payment, reference);
  for (const [approval, shares] of Map.groupBy(parts, (part) => part.approval)) {
    const [first] = shares;
    if (!first) continue;
    const { at, currency } = first;
    yield* announce(
      "transfer",
      [payment, reference, approval],
      { payment },
      {
        transfer: { approval, reference, amount: totalOf(shares), currency, at },
      },
    );
  }
});

export const transfersOf = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Books;
  const rows = yield* readTransfers(sql`
    SELECT t.reference, q.approval, t.refund, r.payment_id AS payment, r.source,
      r.attempt_id AS attempt, t.amount, t.currency, t.at
    FROM payments_refunds r JOIN payments_refund_requests q ON q.id = r.request
    JOIN payments_refund_transfers t ON t.refund = r.id
    WHERE r.payment_id = ${id} OR r.source = ${id}
    ORDER BY t.at, t.rowid`);
  const dashboard = yield* dashboardParts(id);
  return [...rows, ...dashboard]
    .sort((a, b) => a.at - b.at)
    .map(({ amount, currency, ...one }) => ({
      ...one,
      amount: wireMoney(amount, currency),
    }));
});
