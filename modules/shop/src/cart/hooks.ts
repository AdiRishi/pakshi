import { Database } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

/** What the shop does when somebody signs in or deletes their account. */
export const accountHooks = {
  /**
   * The cart of a browser becomes that of the account. If the account has one already, both are
   * joined. An order that the browser began goes along, unless it was for somebody else's address.
   */
  move: Effect.fnUntraced(function* (
    guest: string,
    { id: account, email }: { readonly id: string; readonly email: string },
  ) {
    const { sql } = yield* Database;
    const now = yield* Clock.currentTimeMillis;
    const same = sql`SELECT g.quantity FROM shop_cart_lines g WHERE g.owner = ${guest}
      AND g.variant = l.variant AND g.note = l.note`;
    return [
      sql<object>`UPDATE shop_cart_lines AS l SET quantity = quantity + (${same})
        WHERE owner = ${account} AND EXISTS (${same})`,
      sql<object>`DELETE FROM shop_cart_lines AS g WHERE owner = ${guest}
        AND EXISTS (SELECT 1 FROM shop_cart_lines l WHERE l.owner = ${account}
          AND l.variant = g.variant AND l.note = g.note)`,
      sql<object>`UPDATE shop_cart_lines SET owner = ${account} WHERE owner = ${guest}`,
      sql<object>`INSERT INTO shop_carts (owner, code, order_id, updated_at)
        SELECT ${account}, code, order_id, updated_at FROM shop_carts WHERE owner = ${guest}
        ON CONFLICT (owner) DO UPDATE SET code = coalesce(code, excluded.code),
          order_id = coalesce(order_id, excluded.order_id), updated_at = excluded.updated_at`,
      // An account makes one order at a time, and the other must not keep anything from it, unless
      // the buyer is paying for that one.
      sql<object>`DELETE FROM shop_held WHERE order_id IN
        (SELECT order_id FROM shop_carts WHERE owner = ${guest}
          EXCEPT SELECT order_id FROM shop_carts WHERE owner = ${account}
          EXCEPT SELECT id FROM shop_orders WHERE guest = ${guest} AND pays_until > ${now})`,
      sql<object>`DELETE FROM shop_carts WHERE owner = ${guest}`,
      sql<object>`UPDATE shop_orders SET account_id = ${account} WHERE guest = ${guest}
        AND account_id IS NULL AND (email IS NULL OR lower(email) = lower(${email}))`,
    ];
  }),

  /** The cart goes. Orders stay, as payments do. */
  deleted: Effect.fnUntraced(function* (account: string) {
    const { sql } = yield* Database;
    return [
      sql<object>`DELETE FROM shop_held WHERE order_id IN
        (SELECT order_id FROM shop_carts WHERE owner = ${account})`,
      sql<object>`DELETE FROM shop_cart_lines WHERE owner = ${account}`,
      sql<object>`DELETE FROM shop_carts WHERE owner = ${account}`,
    ];
  }),
};
