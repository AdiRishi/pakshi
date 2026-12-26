import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Call, Database, staffRefusal } from "@repo/module/runtime";
import { startRefund } from "@repo/payments";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import type { orders, OrderShown } from "../contract/orders.ts";
import {
  isPaid,
  type LineRow,
  linesOf,
  type OrderRow,
  poolOf,
  type PaidOrder,
  stillTheirs,
  writeTaxes,
} from "../orders/rows.ts";
import { countToSend } from "../orders/to-send.ts";
import { drop } from "../rules/books.ts";
import { forStaff } from "../texts/staff/index.ts";
import { paidOrder, refuseWith, saveOnce } from "./refuse.ts";

type Things = InputOf<typeof orders, "take_back">["things"];

/** How many of a line come back, also if some go on the shelf and others don't. */
const unitsOf = (things: Things, line: string) =>
  things.reduce((sum, one) => sum + (one.line === line ? one.quantity : 0), 0);

/** What the buyer paid for some things of an order that are still theirs. */
export const priceThings = Effect.fnUntraced(function* ({
  id,
  things,
}: InputOf<typeof orders, "price_of">) {
  const { currency } = yield* paidOrder(id);
  const lines = (yield* linesOf([id])).get(id) ?? [];
  const minorUnits = lines.reduce((sum, line) => {
    const pool = poolOf(line);
    return sum + drop(pool, Math.min(unitsOf(things, line.id), pool.units)).gone.value;
  }, 0);
  return wireMoney(minorUnits, currency);
});

/** Which of the things that are left can come back. The batch of `takeIn` holds to the same. */
export const canComeBack = (
  order: OrderRow,
  lines: readonly LineRow[],
): OrderShown["canComeBack"] => {
  const isHere = ["unsent", "packed"].includes(order.fulfilment_state);
  if (!isPaid(order) || !stillTheirs(lines).length || (order.status === "cancelled" && isHere))
    return "none";
  return isHere ? "some" : "all";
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
  { id, status, fulfilment_state: state }: PaidOrder,
  once: string,
  things: Things,
  amount: number | null,
) {
  const { sql } = yield* Database;
  const refuse = yield* refuseWith;
  const { staff } = yield* Call;
  if (status === "cancelled" && (state === "unsent" || state === "packed"))
    return yield* staffRefusal("condition", forStaff.said("return.stockBack"));
  const lines = new Map(((yield* linesOf([id])).get(id) ?? []).map((line) => [line.id, line]));
  const statements: Statement<object>[] = [];
  for (const [line, some] of Map.groupBy(things, (thing) => thing.line)) {
    const found = lines.get(line);
    const units = unitsOf(some, line);
    if (!found || units > poolOf(found).units)
      return yield* staffRefusal("condition", forStaff.said("return.tooMany"));
    const { left } = drop(poolOf(found), units);
    const restocked = some.reduce((sum, one) => sum + (one.restock ? one.quantity : 0), 0);
    statements.push(
      // A colleague can take something back at the same moment.
      refuse(
        forStaff.said("order.changed"),
        sql`SELECT 1 FROM shop_order_lines WHERE id = ${line}
          AND (returned <> ${found.returned} OR cancelled <> ${found.cancelled})`,
      ),
      sql<object>`UPDATE shop_order_lines SET returned = returned + ${units},
        unbilled_value = ${left.value}, unbilled_taxes = ${writeTaxes(left.taxes)}
        WHERE id = ${line}`,
      sql<object>`UPDATE shop_variants SET stock = stock + ${restocked} WHERE id = ${found.variant}`,
    );
  }
  return [
    sql<object>`INSERT INTO shop_returns ${sql.insert({
      id: once,
      order_id: id,
      things: JSON.stringify(things),
      amount,
      at: yield* Clock.currentTimeMillis,
      by: staff?.name ?? null,
    })}`,
    ...statements,
    ...countToSend(sql, id),
    refuse(
      forStaff.said("return.all"),
      sql`SELECT 1 FROM shop_orders o WHERE o.id = ${id} AND o.status = 'placed'
        AND o.fulfilment_state IN ('unsent', 'packed') AND NOT EXISTS
          (SELECT 1 FROM shop_order_lines l WHERE l.order_id = o.id AND l.kind = 'item'
            AND l.returned + l.cancelled < l.quantity)`,
    ),
  ];
});

export const takeBack = Effect.fn("orders.takeBack")(function* ({
  id,
  once,
  things,
}: InputOf<typeof orders, "take_back">) {
  if (yield* isTakenIn(once, things, null)) return;
  yield* saveOnce(yield* takeIn(yield* paidOrder(id), once, things, null), "shop_returns.");
});

export const takeBackAndRefund = Effect.fn("orders.takeBackAndRefund")(function* ({
  id,
  once,
  things,
  amount: {
    $money: [minorUnits, currency],
  },
}: InputOf<typeof orders, "take_back_and_refund">) {
  const order = yield* paidOrder(id);
  if (minorUnits <= 0 || currency !== order.currency || order.payment_id === null)
    return yield* staffRefusal(
      "invalid",
      forStaff.said("return.amount", { currency: order.currency }),
    );
  if (yield* isTakenIn(once, things, minorUnits)) return;
  const { staff } = yield* Call;
  yield* startRefund({
    target: { payment: order.payment_id },
    amount: { minorUnits, currency },
    keep: true,
    once: `shop:${once}`,
    cause: { _tag: "staff", name: staff?.name ?? "" },
    also: yield* takeIn(order, once, things, minorUnits),
  });
});
