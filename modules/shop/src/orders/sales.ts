import { Database, rowsOf } from "@repo/module/runtime";
import { orderCharges } from "@repo/payments";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";

/**
 * A free replacement inherits the original purchase. CROSS JOIN keeps SQLite probing
 * payments by order instead of reading all paid attempts for each link.
 */
export const testPurchase = `EXISTS (
  WITH RECURSIVE origins(id) AS (
    SELECT shop_orders.id
    UNION ALL SELECT c.order_id FROM origins JOIN shop_claims c ON c.replacement = origins.id
  )
  SELECT 1 FROM origins CROSS JOIN (${orderCharges}) receipts WHERE receipts.goods = origins.id AND receipts.is_test
)`;

/** A free purchase counts once. The zero receipt that releases an exchange is not another purchase. */
export const salesActivity = (sql: SqlClient, movements: Statement<object>) =>
  sql`SELECT m.* FROM (${movements}) m
    WHERE m.amount > 0 OR NOT EXISTS (SELECT 1 FROM shop_claims WHERE replacement = m.id)`;

/** A later edit can turn a free exchange into a paid upgrade, or remove the charge. */
export const countsAsPurchase = `NOT EXISTS (SELECT 1 FROM shop_claims WHERE replacement = shop_orders.id)
  OR EXISTS (SELECT 1 FROM (${orderCharges}) WHERE goods = shop_orders.id AND NOT is_test)`;

/** A paid replacement can still have returns of its own after cancellation. */
export const countsAsFundingUse = `(u.destination IS NULL OR NOT EXISTS (
  SELECT 1 FROM shop_order_lines l JOIN shop_orders o ON o.id=l.order_id
  WHERE l.id=u.destination AND o.status='cancelled' AND o.paid_once=0
))`;

const readLinked = rowsOf(Schema.Struct({ id: Schema.String }));

/** Sibling exchanges can both be waiting for the first nonzero payment. */
export const linkedOrders = Effect.fnUntraced(function* ({ order }: { readonly order: string }) {
  const { sql } = yield* Database;
  const rows = yield* readLinked(sql`WITH RECURSIVE related(id) AS (
    SELECT ${order}
    UNION SELECT c.order_id FROM related r JOIN shop_claims c ON c.replacement=r.id
    UNION SELECT c.replacement FROM related r JOIN shop_claims c ON c.order_id=r.id
      WHERE c.replacement IS NOT NULL
  ) SELECT id FROM related WHERE id <> ${order}`);
  return rows.map(({ id }) => id);
});
