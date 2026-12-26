import type { SqlClient } from "effect/sql/SqlClient";

/**
 * Counts how many of each thing of an order wait to be sent, and copies the state of its parcel. It
 * follows, in the same batch, whatever changes the order, its parcel or what came back.
 */
export const countToSend = (sql: SqlClient, order: string) => [
  sql<object>`UPDATE shop_orders SET fulfilment_state = coalesce(
    (SELECT state FROM shop_parcels WHERE order_id = ${order}), 'unsent') WHERE id = ${order}`,
  sql<object>`UPDATE shop_order_lines SET to_send = iif(kind = 'item' AND EXISTS (
      SELECT 1 FROM shop_orders WHERE id = ${order} AND status = 'placed'
        AND fulfilment_state IN ('unsent', 'packed')), quantity - cancelled - returned, 0)
    WHERE order_id = ${order}`,
];
