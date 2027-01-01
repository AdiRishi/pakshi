import { Database, isOneOf, forgetThings, rowsOf } from "@repo/module/runtime";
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
  const unpaid = sql`${isOneOf(sql, "id", ids)} AND status <> 'placed'`;
  const ending = sql`order_id IN (SELECT id FROM shop_orders WHERE ${unpaid})`;
  const removed = sql`${isOneOf(sql, "order_id", ids)} AND order_id NOT IN (SELECT id FROM shop_orders)`;
  yield* batch([
    ...(yield* forgetThings({
      kind: "order",
      ids: sql`SELECT id FROM shop_orders WHERE ${unpaid}`,
    })),
    // These refer to their order, so they go first.
    ...["shop_returns", "shop_return_requests", "shop_order_edits", "shop_order_revisions"].map(
      (table) => sql`DELETE FROM ${sql(table)} WHERE ${ending}`,
    ),
    // One that was paid at this moment stays, with everything that belongs to it.
    sql`DELETE FROM shop_orders WHERE ${unpaid}`,
    sql`UPDATE shop_carts SET order_id = NULL WHERE ${removed}`,
    sql`DELETE FROM shop_parcel_lines WHERE parcel_id IN (SELECT id FROM shop_parcels
      WHERE ${removed})`,
    ...["shop_order_lines", "shop_order_terms", "shop_holds", "shop_parcels"].map(
      (table) => sql`DELETE FROM ${sql(table)} WHERE ${removed}`,
    ),
  ]);
});
