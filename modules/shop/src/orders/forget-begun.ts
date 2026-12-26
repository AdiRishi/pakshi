import { Database, forgetThings, rowsOf } from "@repo/module/runtime";
import { closeUnpaid, forgetUnpaid } from "@repo/payments";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const Begun = Schema.Struct({ id: Schema.String, payment_id: Schema.NullOr(Schema.String) });
export const readBegun = rowsOf(Begun);

/** Deletes orders that somebody began and nobody paid, with all that is known of them. */
export const forgetBegun = Effect.fnUntraced(function* (orders: readonly (typeof Begun.Type)[]) {
  const { sql, batch } = yield* Database;
  // Nobody can pay it from now on.
  for (const { payment_id: payment } of orders) if (payment !== null) yield* closeUnpaid(payment);
  const ids = orders.map(({ id }) => id);
  yield* forgetUnpaid(ids);
  const theirs = sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;
  yield* batch([
    ...(yield* forgetThings({
      kind: "order",
      ids: sql`SELECT id FROM shop_orders WHERE id IN ${theirs} AND status <> 'placed'`,
    })),
    // One that was paid at this moment stays, with everything that belongs to it.
    sql`DELETE FROM shop_orders WHERE id IN ${theirs} AND status <> 'placed'`,
    sql`UPDATE shop_carts SET order_id = NULL WHERE order_id IN ${theirs}
      AND order_id NOT IN (SELECT id FROM shop_orders)`,
    sql`DELETE FROM shop_parcel_lines WHERE parcel_id IN (SELECT id FROM shop_parcels
      WHERE order_id IN ${theirs} AND order_id NOT IN (SELECT id FROM shop_orders))`,
    ...["shop_order_lines", "shop_order_terms", "shop_holds", "shop_parcels", "shop_returns"].map(
      (table) => sql`DELETE FROM ${sql(table)} WHERE order_id IN ${theirs}
        AND order_id NOT IN (SELECT id FROM shop_orders)`,
    ),
  ]);
});
