import { isOneOf, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Books } from "./books.ts";

const readPayments = rowsOf(Schema.Struct({ payment: Schema.String }));

/**
 * Those of these payments whose money has arrived and couldn't be written down yet. They are still open
 * in the books, and nobody may pay them a second time.
 */
export const uncountedOf = Effect.fnUntraced(function* (payments: readonly string[]) {
  const { sql } = yield* Books;
  const rows = yield* readPayments(sql`SELECT payment_id AS payment FROM payments_attention
    WHERE ${isOneOf(sql, "payment_id", payments)} AND solved_at IS NULL
      AND alert ->> '_tag' IN ('uncounted', 'unknown_money')`);
  return new Set(rows.map(({ payment }) => payment));
});
