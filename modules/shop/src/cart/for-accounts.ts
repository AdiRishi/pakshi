import { Database, keepThingsOf } from "@repo/module/runtime";
import { Books } from "@repo/payments";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { newLink } from "../order-page/url.ts";
import { forStaff } from "../texts/staff/index.ts";
import { guestCart } from "./owner.ts";

interface Moved {
  /** `null` in a browser that had no cart. */
  readonly guest: string | null;
  readonly account: string;
  /** Only Pakshi sign-in proves an address here. App users claim purchases separately. */
  readonly email?: string;
}
/**
 * The cart of a browser becomes that of the account. If the account has one already, both are joined.
 * An order that the browser began goes along, unless it was for somebody else's address.
 */
export const moveCart = Effect.fnUntraced(function* ({ guest, account, email }: Moved) {
  const { sql, batch } = yield* Database;
  const from = guestCart(guest);
  if (email === undefined) {
    const [cart] = yield* sql`SELECT 1 FROM shop_carts WHERE owner = ${from}`;
    if (!cart) return;
  }
  const checkout = email === undefined ? sql`NULL` : sql`order_id`;
  const now = yield* Clock.currentTimeMillis;
  const same = sql`SELECT g.quantity FROM shop_cart_lines g WHERE g.owner = ${from}
      AND g.variant = l.variant AND g.note = l.note`;
  yield* batch([
    sql`UPDATE shop_cart_lines AS l SET quantity = quantity + (${same})
        WHERE owner = ${account} AND EXISTS (${same})`,
    sql`DELETE FROM shop_cart_lines AS g WHERE owner = ${from}
        AND EXISTS (SELECT 1 FROM shop_cart_lines l WHERE l.owner = ${account}
          AND l.variant = g.variant AND l.note = g.note)`,
    sql`UPDATE shop_cart_lines SET owner = ${account} WHERE owner = ${from}`,
    sql`INSERT INTO shop_carts (owner, code, order_id, updated_at)
        SELECT ${account}, code, ${checkout}, updated_at FROM shop_carts WHERE owner = ${from}
        ON CONFLICT (owner) DO UPDATE SET code = coalesce(code, excluded.code),
          order_id = coalesce(order_id, excluded.order_id), updated_at = excluded.updated_at`,
    // An account makes one order at a time, and the other must not keep anything from it, unless
    // the buyer is paying for that one.
    sql`DELETE FROM shop_holds WHERE order_id IN
        (SELECT order_id FROM shop_carts WHERE owner = ${from}
          EXCEPT SELECT order_id FROM shop_carts WHERE owner = ${account}
          EXCEPT SELECT id FROM shop_orders WHERE guest = ${guest} AND payment_id IS NOT NULL
            AND held_until > ${now})`,
    sql`DELETE FROM shop_carts WHERE owner = ${from}`,
  ]);
  if (email === undefined) return;
  yield* batch([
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
  readonly before: string | null;
  readonly now: string | null;
}
/**
 * Emails about an order go to the new address, with a new link, and staff find the order by it. If staff
 * correct what a guest typed, that holds for the orders of this person too, and for their payments. These
 * still belong to no account, because nobody has proven either address.
 */
export const readdressOrders = Effect.fnUntraced(function* ({
  before: old,
  now,
  ...owner
}: Readdressed) {
  const { sql, batch } = yield* Database;
  const { payments } = yield* Books;
  const before = old?.toLowerCase() ?? null;
  const moving = sql`${yield* theirs(owner)} AND lower(email) IS ${before}`;
  const ofGuest = sql`person_id = ${owner.account} AND account_id IS NULL AND lower(email) IS ${before}`;
  yield* batch([
    payments.updateAll(
      sql`lower(buyer_email) IS ${before}
        AND id IN (SELECT payment_id FROM shop_orders WHERE ${ofGuest})`,
      { buyerEmail: now },
    ),
    now === null
      ? sql`DELETE FROM shop_order_terms WHERE term = ${before} AND order_id IN
          (SELECT id FROM shop_orders WHERE ${moving})`
      : sql`UPDATE OR REPLACE shop_order_terms SET term = ${now.toLowerCase()}
          WHERE term = ${before} AND order_id IN (SELECT id FROM shop_orders
            WHERE (${moving}) OR (${ofGuest}))`,
    sql`UPDATE shop_orders SET email = ${now}, account_id = ${owner.account}, link = ${newLink(sql)}
      WHERE ${moving}`,
    sql`UPDATE shop_orders SET email = ${now}, link = ${newLink(sql)} WHERE ${ofGuest}`,
    ...(yield* keepThingsOf(owner.account, {
      kind: "order",
      ids: sql`SELECT id FROM shop_orders WHERE account_id = ${owner.account}`,
    })),
  ]);
});

/** The cart goes with its owner. */
export const forgetCart = Effect.fnUntraced(function* ({ account }: { readonly account: string }) {
  const { sql, batch } = yield* Database;
  yield* batch([
    sql`DELETE FROM shop_holds WHERE order_id IN
        (SELECT order_id FROM shop_carts WHERE owner = ${account})`,
    sql`DELETE FROM shop_cart_lines WHERE owner = ${account}`,
    sql`DELETE FROM shop_carts WHERE owner = ${account}`,
  ]);
});

export const whatTheyOrdered = Effect.fnUntraced(function* (owner: Owner) {
  const { sql } = yield* Database;
  const found = yield* sql`SELECT 1 FROM shop_orders WHERE ${yield* theirs(owner)} LIMIT 1`;
  return found.length
    ? [{ needs: "orders.read" as const, label: forStaff.said("opens.orders") }]
    : [];
});

export const claimOrders = Effect.fnUntraced(function* ({
  account,
  person,
}: {
  readonly account: string;
  readonly person: string | null;
}) {
  const { sql } = yield* Database;
  yield* sql`UPDATE shop_orders SET person_id = ${account}, account_id = ${account}, guest = NULL
    WHERE person_id = ${person ?? account} AND account_id IS NULL`;
});
