import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { watchedStates } from "../rules/attempts.ts";

/**
 * Deletes the payments for goods that nobody bought, with who might have. One stays while money can
 * still come for it, or if some came after it was closed.
 */
export const forgetUnpaid = Effect.fnUntraced(function* (goods: readonly string[]) {
  const { sql, batch } = yield* Database;
  const unpaid = sql`SELECT p.id FROM payments p
    WHERE p.goods IN (SELECT value FROM json_each(${JSON.stringify(goods)})) AND p.state = 'closed'
      AND NOT EXISTS (SELECT 1 FROM payments_attempts a WHERE a.payment_id = p.id
        AND ${sql.in("a.state", [...watchedStates, "paid"])})`;
  yield* batch([
    ...["payments_news", "payments_story", "payments_attention", "payments_attempts"].map(
      (table) => sql`DELETE FROM ${sql(table)} WHERE payment_id IN (${unpaid})`,
    ),
    sql`DELETE FROM payments WHERE id IN (${unpaid})`,
  ]).pipe(Effect.catchTag("RuleBroken", Effect.die));
});
