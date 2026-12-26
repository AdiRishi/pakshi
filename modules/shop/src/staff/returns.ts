import { wireMoney } from "@repo/definition/wire";
import { Call, Database, staffRefusal } from "@repo/module/runtime";
import { startRefund } from "@repo/payments";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { StaffInput, StaffOutput } from "../contract/staff.ts";
import { linesOf, stillTheirs, type LineRow, type PlacedOrder } from "../orders/rows.ts";
import { countToSend } from "../orders/to-send.ts";
import { paidFor } from "../rules/totals.ts";
import { forStaff } from "../texts/staff/index.ts";
import { placedOrder, refuseWith, saveOnce } from "./refuse.ts";

type Things = StaffInput<"shop.take_back">["things"];

/** What the buyer paid for some things of an order that are still theirs. */
export const priceThings = Effect.fnUntraced(function* ({
  id,
  things,
}: StaffInput<"shop.price_things">) {
  const { currency } = yield* placedOrder(id);
  const lines = (yield* linesOf([id])).get(id) ?? [];
  const minorUnits = things.reduce((sum, { line, quantity }) => {
    const found = lines.find((one) => one.id === line);
    return found ? sum + paidFor(found, found.returned, quantity) : sum;
  }, 0);
  return wireMoney(minorUnits, currency);
});

/** Which of the things that are left can come back. The batch of `takeIn` holds to the same. */
export const canComeBack = (
  { state, sent_at: sentAt }: PlacedOrder,
  lines: readonly LineRow[],
): StaffOutput<"shop.order">["canComeBack"] => {
  if (!stillTheirs(lines).length || (state === "cancelled" && sentAt === null)) return "none";
  return state === "paid" ? "some" : "all";
};

/**
 * Whether these things came back already, because the answer to the same click got lost. Whoever
 * chose something else since then hears that the first try worked.
 */
const isTakenIn = Effect.fnUntraced(function* (
  once: string,
  things: Things,
  amount: number | null,
) {
  const { sql } = yield* Database;
  const [before] = yield* sql<{ things: string; amount: number | null }>`SELECT things, amount
    FROM shop_returns WHERE id = ${once}`;
  if (!before) return false;
  if (before.things === JSON.stringify(things) && before.amount === amount) return true;
  return yield* staffRefusal("condition", forStaff.said("return.doneBefore"));
});

/** Everything that changes in the shop when things come back, for one batch. */
const takeIn = Effect.fnUntraced(function* (
  { id }: PlacedOrder,
  once: string,
  things: Things,
  amount: number | null,
) {
  const { sql } = yield* Database;
  const refuse = yield* refuseWith;
  const { staff } = yield* Call;
  const list = JSON.stringify(things);
  return [
    sql<object>`INSERT INTO shop_returns ${sql.insert({
      id: once,
      order_id: id,
      things: list,
      amount,
      at: yield* Clock.currentTimeMillis,
      by: staff?.name ?? null,
    })}`,
    ...things.flatMap(({ line, quantity, restock }) => [
      sql<object>`UPDATE shop_order_lines SET returned = returned + ${quantity}
        WHERE id = ${line} AND order_id = ${id}`,
      ...(restock
        ? [
            sql<object>`UPDATE shop_variants SET stock = stock + ${quantity}
              WHERE id = (SELECT variant FROM shop_order_lines
                WHERE id = ${line} AND order_id = ${id})`,
          ]
        : []),
    ]),
    countToSend(sql, id),
    refuse(
      forStaff.said("return.tooMany"),
      sql`SELECT 1 FROM json_each(${list}) thing LEFT JOIN shop_order_lines l
          ON l.id = thing.value ->> 'line' AND l.order_id = ${id}
        WHERE l.id IS NULL OR l.returned > l.quantity`,
    ),
    refuse(
      forStaff.said("return.all"),
      sql`SELECT 1 FROM shop_orders o WHERE o.id = ${id} AND o.state = 'paid' AND NOT EXISTS
        (SELECT 1 FROM shop_order_lines l WHERE l.order_id = o.id AND l.returned < l.quantity)`,
    ),
    refuse(
      forStaff.said("return.stockBack"),
      sql`SELECT 1 FROM shop_orders
        WHERE id = ${id} AND state = 'cancelled' AND sent_at IS NULL`,
    ),
  ];
});

export const takeBack = Effect.fn("shop.takeBack")(function* ({
  id,
  once,
  things,
}: StaffInput<"shop.take_back">) {
  if (yield* isTakenIn(once, things, null)) return null;
  yield* saveOnce(yield* takeIn(yield* placedOrder(id), once, things, null), "shop_returns.");
  return null;
});

export const takeBackAndRefund = Effect.fn("shop.takeBackAndRefund")(function* ({
  id,
  once,
  things,
  amount: {
    $money: [minorUnits, currency],
  },
}: StaffInput<"shop.take_back_and_refund">) {
  const order = yield* placedOrder(id);
  if (minorUnits <= 0 || currency !== order.currency || order.payment_id === null)
    return yield* staffRefusal(
      "invalid",
      forStaff.said("return.amount", { currency: order.currency }),
    );
  if (yield* isTakenIn(once, things, minorUnits)) return null;
  const { staff } = yield* Call;
  yield* startRefund({
    target: { payment: order.payment_id },
    amount: { minorUnits, currency },
    keep: true,
    once: `shop:${once}`,
    cause: { _tag: "staff", name: staff?.name ?? "" },
    also: yield* takeIn(order, once, things, minorUnits),
  });
  return null;
});
