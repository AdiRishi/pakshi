import { Database, keepThingsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { newLink } from "../order-page/url.ts";
import { forStaff } from "../texts/staff/index.ts";

interface Moved {
  /** `null` in a browser that had no cart. */
  readonly guest: string | null;
  readonly account: string;
  readonly email: string;
}
/**
 * The cart of a browser becomes that of the account. If the account has one already, both are joined.
 * An order that the browser began goes along, unless it was for somebody else's address.
 */
export const moveCart = Effect.fnUntraced(function* ({ guest, account, email }: Moved) {
  const { sql, batch } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const same = sql`SELECT g.quantity FROM shop_cart_lines g WHERE g.owner = ${guest}
      AND g.variant = l.variant AND g.note = l.note`;
  yield* batch([
    sql`UPDATE shop_cart_lines AS l SET quantity = quantity + (${same})
        WHERE owner = ${account} AND EXISTS (${same})`,
    sql`DELETE FROM shop_cart_lines AS g WHERE owner = ${guest}
        AND EXISTS (SELECT 1 FROM shop_cart_lines l WHERE l.owner = ${account}
          AND l.variant = g.variant AND l.note = g.note)`,
    sql`UPDATE shop_cart_lines SET owner = ${account} WHERE owner = ${guest}`,
    sql`INSERT INTO shop_carts (owner, code, order_id, updated_at)
        SELECT ${account}, code, order_id, updated_at FROM shop_carts WHERE owner = ${guest}
        ON CONFLICT (owner) DO UPDATE SET code = coalesce(code, excluded.code),
          order_id = coalesce(order_id, excluded.order_id), updated_at = excluded.updated_at`,
    // An account makes one order at a time, and the other must not keep anything from it, unless
    // the buyer is paying for that one.
    sql`DELETE FROM shop_holds WHERE order_id IN
        (SELECT order_id FROM shop_carts WHERE owner = ${guest}
          EXCEPT SELECT order_id FROM shop_carts WHERE owner = ${account}
          EXCEPT SELECT id FROM shop_orders WHERE guest = ${guest} AND payment_id IS NOT NULL
            AND held_until > ${now})`,
    sql`DELETE FROM shop_carts WHERE owner = ${guest}`,
    sql`UPDATE shop_orders SET account_id = ${account} WHERE guest = ${guest}
        AND account_id IS NULL AND (email IS NULL OR lower(email) = lower(${email}))`,
    ...(yield* keepThingsOf(account, {
      kind: "order",
      ids: sql`SELECT id FROM shop_orders WHERE account_id = ${account}`,
    })),
  ]);
});

interface Owner {
  readonly account: string;
  readonly proven: string | null;
}
/**
 * The orders of a person: those of their account, and those that somebody placed with an address that
 * they have signed in with. Somebody can still be at the checkout with an open one in another browser.
 * What an account opens and what moves with it both come from here.
 */
const theirs = Effect.fnUntraced(function* ({ account, proven }: Owner) {
  const { sql } = yield* Database;
  return sql`(account_id = ${account} OR (account_id IS NULL AND status <> 'draft'
    AND lower(email) = ${proven?.toLowerCase() ?? null}))`;
});

interface Readdressed extends Owner {
  readonly before: string;
  readonly now: string;
}
/** Emails about an order go to the new address, with a new link, and staff find the order by it. */
export const readdressOrders = Effect.fnUntraced(function* ({
  before: old,
  now,
  ...owner
}: Readdressed) {
  const { sql, batch } = yield* Database;
  const before = old.toLowerCase();
  const moving = sql`${yield* theirs(owner)} AND lower(email) = ${before}`;
  yield* batch([
    sql`UPDATE OR REPLACE shop_order_terms SET term = ${now.toLowerCase()}
      WHERE term = ${before} AND order_id IN (SELECT id FROM shop_orders WHERE ${moving})`,
    sql`UPDATE shop_orders SET email = ${now}, account_id = ${owner.account}, link = ${newLink(sql)}
      WHERE ${moving}`,
    ...(yield* keepThingsOf(owner.account, {
      kind: "order",
      ids: sql`SELECT id FROM shop_orders WHERE account_id = ${owner.account}`,
    })),
  ]);
});

interface Erased {
  readonly account: string;
  readonly addresses: readonly string[];
}
/**
 * The cart goes. Orders stay, as payments do, and what staff wrote about them goes with the person. No
 * link in an old email opens them any more.
 */
export const forgetCart = Effect.fnUntraced(function* ({ account, addresses }: Erased) {
  const { sql, batch } = yield* Database;
  const ids = sql<object>`SELECT id FROM shop_orders WHERE account_id = ${account}
    OR (account_id IS NULL AND lower(email) IN (SELECT value FROM json_each(${JSON.stringify(addresses)})))`;
  yield* batch([
    ...(yield* keepThingsOf(account, { kind: "order", ids })),
    sql`DELETE FROM shop_holds WHERE order_id IN
        (SELECT order_id FROM shop_carts WHERE owner = ${account})`,
    sql`DELETE FROM shop_cart_lines WHERE owner = ${account}`,
    sql`DELETE FROM shop_carts WHERE owner = ${account}`,
    sql`UPDATE shop_orders SET link = ${newLink(sql)} WHERE id IN (${ids})`,
  ]);
});

export const whatTheyOrdered = Effect.fnUntraced(function* (owner: Owner) {
  const { sql } = yield* Database;
  const found = yield* sql`SELECT 1 FROM shop_orders WHERE ${yield* theirs(owner)} LIMIT 1`;
  return found.length
    ? [{ needs: "orders.read" as const, label: forStaff.said("opens.orders") }]
    : [];
});
