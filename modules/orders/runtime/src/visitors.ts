import type { Database } from "@pakshi/runtime";
import type { OrderByCheckout, OrderQuery, OwnOrderPage, OwnOrders } from "@repo/orders-contract";
import { and, eq, or, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { digest } from "./digest.js";
import { receipt, type Records } from "./records.js";
import { links, orders } from "./tables.js";

const linkLifetime = 24 * 60 * 60 * 1000;

export function openVisitors({ db, run }: Database["Service"], { find, page }: Records) {
  return {
    /** For the buyer, or for whoever holds a private link that still works. */
    get: Effect.fnUntraced(function* ({ orderId, token }: OrderQuery, buyer: string | null) {
      const now = yield* Clock.currentTimeMillis;
      const hash = token === undefined ? null : yield* digest(token);
      const order = yield* find(
        sql`${orders.orderId} = ${orderId} AND ${or(
          buyer === null ? sql`0` : eq(orders.buyer, buyer),
          hash === null
            ? sql`0`
            : sql`EXISTS (SELECT 1 FROM orders_private_links l
                WHERE l.order_id = ${orderId} AND l.token_hash = ${hash} AND l.expires_at > ${now})`,
        )}`,
      );
      return order && receipt(order);
    }),

    byCheckout: Effect.fnUntraced(function* (
      { checkoutId }: OrderByCheckout,
      buyer: string | null,
    ) {
      if (buyer === null) return null;
      const order = yield* find(
        sql`${and(eq(orders.checkoutId, checkoutId), eq(orders.buyer, buyer))}`,
      );
      return order && receipt(order);
    }),

    list: Effect.fnUntraced(function* (query: OwnOrders, buyer: string | null) {
      if (buyer === null) return { items: [], nextCursor: null } satisfies OwnOrderPage;
      const { items, nextCursor } = yield* page(eq(orders.buyer, buyer), query);
      return { items: items.map(receipt), nextCursor } satisfies OwnOrderPage;
    }),

    /** A new link replaces the last one. Null if there is no such order. */
    issueLink: Effect.fnUntraced(function* (orderId: string) {
      const token = crypto.randomUUID();
      const tokenHash = yield* digest(token);
      const expiresAt = (yield* Clock.currentTimeMillis) + linkLifetime;
      const [saved] = yield* run(
        db
          .insert(links)
          .select(
            sql`SELECT order_id, ${tokenHash}, ${expiresAt} FROM ${orders} WHERE order_id = ${orderId}`,
          )
          .onConflictDoUpdate({ target: links.orderId, set: { tokenHash, expiresAt } })
          .returning({ orderId: links.orderId }),
      );
      return saved ? { token, expiresAt } : null;
    }),
  };
}
