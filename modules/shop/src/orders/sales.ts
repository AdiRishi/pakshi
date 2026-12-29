import { testOrderReceipts } from "@repo/payments";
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
  SELECT 1 FROM origins CROSS JOIN (${testOrderReceipts}) receipts WHERE receipts.goods = origins.id
)`;

/** A free purchase counts once. The zero receipt that releases an exchange is not another purchase. */
export const salesActivity = (sql: SqlClient, movements: Statement<object>) =>
  sql`SELECT m.* FROM (${movements}) m
    WHERE m.amount > 0 OR NOT EXISTS (SELECT 1 FROM shop_claims WHERE replacement = m.id)`;
