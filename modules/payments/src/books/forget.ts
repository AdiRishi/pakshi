import { forgetThings, isOneOf, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { watchedStates } from "../rules/attempts.ts";
import { Books } from "./books.ts";

/**
 * Keep a closed payment while money can still arrive or a receipt exists, even after a reversal.
 */
export const forgetUnpaid = Effect.fnUntraced(function* (goods: readonly string[]) {
  const { sql } = yield* Books;
  const unpaid = sql`SELECT p.id FROM payments p
    WHERE ${isOneOf(sql, "p.goods", goods)} AND p.state = 'closed'
      AND NOT EXISTS (SELECT 1 FROM payments_attempts a WHERE a.payment_id = p.id
        AND (${sql.in("a.state", [...watchedStates, "paid"])}
          OR EXISTS (SELECT 1 FROM payments_receipts WHERE attempt_id = a.id)))`;
  for (const table of [
    "payments_news",
    "payments_story",
    "payments_attention",
    // Whether one is unpaid depends on its attempts, so they go last.
    "payments_attempts",
  ])
    yield* sql`DELETE FROM ${sql(table)} WHERE payment_id IN (${unpaid})`;
  for (const statement of yield* forgetThings({ kind: "payment", ids: unpaid })) yield* statement;
  yield* sql`DELETE FROM payments WHERE id IN (${unpaid})`;
}, transaction);
