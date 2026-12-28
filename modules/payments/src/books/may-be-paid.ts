import { isOneOf, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "./books.ts";

/** A provider was asked for the money of these, and hasn't said what became of it. */
export const silentPayments = Effect.map(
  Books,
  ({ sql, payable }) => sql`SELECT payment_id AS id FROM payments_attempts
    WHERE look_at IS NOT NULL AND silent_since IS NOT NULL AND ${payable}
      AND payment_id IS NOT NULL`,
);

const readIds = rowsOf(Schema.Struct({ id: Schema.String }));

/**
 * Those of these payments that the buyer may have paid already, although the books still have them as
 * open: a provider is silent, or it has money that isn't written down. Until that is known, nobody
 * asks for the money again, and nothing ends because it is missing.
 */
export const mayBePaid = Effect.fnUntraced(function* (payments: readonly string[]) {
  const { sql } = yield* Books;
  const rows = yield* readIds(sql`SELECT id FROM (${yield* silentPayments}
      UNION ALL SELECT payment_id FROM payments_attention
        WHERE solved_at IS NULL AND alert ->> '_tag' IN ('uncounted', 'unknown_money', 'wrong_amount'))
    WHERE ${isOneOf(sql, "id", payments)}`);
  return new Set(rows.map(({ id }) => id));
});
