import type { SqlClient } from "effect/sql/SqlClient";

/**
 * Counts how many of each thing of an order wait to be sent. It follows, in the same batch, whatever
 * changes the state of the order or what came back.
 */
export const countToSend = (sql: SqlClient, order: string) =>
  sql<object>`UPDATE shop_order_lines SET to_send = CASE
      (SELECT state FROM shop_orders WHERE id = ${order}) WHEN 'paid' THEN quantity - returned ELSE 0 END
    WHERE order_id = ${order}`;
