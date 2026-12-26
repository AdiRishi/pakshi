import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { LineRow } from "../orders/rows.ts";

/**
 * How many pieces of each line aren't there, because buyers have paid for more than there is. The latest
 * orders wait: whoever ordered first gets what is on the shelf. `CROSS JOIN` makes SQLite begin with what
 * is short, which is mostly nothing.
 */
export const missingOf = Effect.fnUntraced(function* (orders: readonly string[]) {
  const { sql } = yield* Database;
  const wanted = sql`SELECT value FROM json_each(${JSON.stringify(orders)})`;
  const rows = yield* sql<{ id: string; missing: number }>`SELECT id,
      min(to_send, short - (sum(to_send) OVER latest - to_send)) AS missing
    FROM (SELECT l.id, l.variant, l.position, l.to_send, -v.stock AS short, o.number
      FROM shop_variants v CROSS JOIN shop_order_lines l ON l.variant = v.id AND l.to_send > 0
        JOIN shop_orders o ON o.id = l.order_id
      WHERE v.stock < 0 AND v.id IN (SELECT variant FROM shop_order_lines
        WHERE order_id IN (${wanted})))
    WINDOW latest AS (PARTITION BY variant ORDER BY number DESC, position DESC
      ROWS UNBOUNDED PRECEDING)`;
  const missing = new Map(rows.map((row) => [row.id, Math.max(0, row.missing)]));
  return ({ id }: LineRow) => missing.get(id) ?? 0;
});
