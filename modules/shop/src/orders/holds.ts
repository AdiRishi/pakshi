import { refuseIf } from "@repo/data";
import { Database, Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { redeemed } from "../cart/code.ts";
import { checkHeldStock, dropLostStock, holdStock } from "../stock/hold.ts";
import { heldByOthers } from "./held.ts";
import type { OrderRow } from "./rows.ts";

/*
 * A draft keeps things and a code for its buyer until a time. It never gets more than there is. Once
 * it is placed, its things are out of the stock, and it keeps nothing any more.
 */

const usedUp = new Refusal({ code: "condition", message: "The code has been used up." });

/** Whether a draft still has what it keeps. */
const isHeld = Effect.fnUntraced(function* ({ held_until: until }: Pick<OrderRow, "held_until">) {
  return until !== null && until > (yield* Clock.currentTimeMillis);
});

/**
 * Stops a batch if a draft keeps more than there is. One that still has its things loses nothing to those
 * who came later. If staff count less while several pay, the older drafts go first.
 */
const checkHolds = Effect.fnUntraced(function* (order: string, others: "all" | "older") {
  const { sql } = yield* Database;
  const refuse = yield* refuseIf;
  return [
    yield* checkHeldStock(order, others),
    refuse(
      usedUp,
      sql`SELECT 1 FROM shop_holds h JOIN shop_codes c ON c.id = h.key
        WHERE h.order_id = ${order} AND h.kind = 'code'
          AND c.most < ${redeemed(sql)} + h.amount + ${yield* heldByOthers("code", "h.key", order, others)}`,
    ),
  ];
});

const holdUntil = Effect.fnUntraced(function* (order: string, until: number) {
  const { sql } = yield* Database;
  return sql<object>`UPDATE shop_orders SET held_until = max(coalesce(held_until, 0), ${until})
    WHERE id = ${order}`;
});

/**
 * Keeps things for whoever goes to the checkout. What the draft had already stays, because its buyer may
 * be paying for that in another tab.
 */
export const holdThings = Effect.fnUntraced(function* (
  order: Pick<OrderRow, "id" | "held_until">,
  things: readonly { readonly variant: string; readonly quantity: number }[],
  until: number,
) {
  const { sql } = yield* Database;
  const { id } = order;
  return [
    (yield* isHeld(order))
      ? yield* dropLostStock(id)
      : sql<object>`DELETE FROM shop_holds WHERE order_id = ${id}`,
    yield* holdStock(id, things),
    ...(yield* checkHolds(id, "all")),
    yield* holdUntil(id, until),
  ];
});

/** Keeps exactly the lines and the code of a draft, which the same batch has saved. */
export const holdOrder = Effect.fnUntraced(function* (order: string, until: number) {
  const { sql } = yield* Database;
  return [
    sql<object>`DELETE FROM shop_holds WHERE order_id = ${order}`,
    sql<object>`DELETE FROM shop_order_components WHERE order_id=${order}`,
    sql<object>`INSERT INTO shop_order_components (order_id,variant,item,units)
      SELECT ${order},variant,item,units FROM shop_components WHERE variant IN (
        SELECT variant FROM shop_order_lines WHERE order_id=${order} AND kind='item')`,
    sql<object>`INSERT INTO shop_holds (order_id, kind, key, amount)
      SELECT l.order_id, 'stock', c.item, sum(l.quantity*c.units) FROM shop_order_lines l
        JOIN shop_order_components c ON c.variant=l.variant AND c.order_id=l.order_id
        WHERE l.order_id = ${order} GROUP BY c.item
      UNION ALL SELECT id, 'code', promotion_id, 1 FROM shop_orders
        WHERE id = ${order} AND promotion_id IS NOT NULL`,
    ...(yield* checkHolds(order, "all")),
    yield* holdUntil(order, until),
  ];
});

/** Keeps the same for longer. If the time was over, others may have it by now. */
export const holdLonger = Effect.fnUntraced(function* (order: OrderRow, until: number) {
  return [
    ...(yield* checkHolds(order.id, (yield* isHeld(order)) ? "older" : "all")),
    yield* holdUntil(order.id, until),
  ];
});

/** Others can have all that a draft kept. */
export const endHolds = Effect.fnUntraced(function* (order: string) {
  const { sql } = yield* Database;
  return [
    sql<object>`DELETE FROM shop_holds WHERE order_id = ${order}`,
    sql<object>`UPDATE shop_orders SET held_until = NULL WHERE id = ${order}`,
  ];
});
