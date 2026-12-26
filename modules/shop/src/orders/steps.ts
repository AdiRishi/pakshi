import { ask, Database, Events, Jobs, readerFor } from "@repo/module/runtime";
import { orderMoney } from "@repo/payments/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { drop } from "../rules/books.ts";
import { forVisitors } from "../texts/index.ts";
import { carryOut } from "./carry-out.ts";
import { closeUnpaidJob } from "./close-unpaid.ts";
import { endHolds } from "./holds.ts";
import { presentOrder } from "./present.ts";
import { itemsIn, type LineRow, type OrderRow, poolOf, writeTaxes } from "./rows.ts";
import { writeOrderTerms } from "./terms.ts";
import { countToSend } from "./to-send.ts";

/*
 * What can happen to an order. Each step runs in the transaction of whoever takes it, which has read the
 * order in the same transaction.
 */

export interface Described {
  readonly order: OrderRow;
  readonly lines: readonly LineRow[];
}

const jumpAfterRestore = 10_000;

const nextNumber = Effect.gen(function* () {
  const { sql } = yield* Database;
  const restores = sql`(SELECT count(*) FROM pakshi_restores WHERE restored_at > 0)`;
  const [last] = yield* sql<{ number: number }>`UPDATE shop_last_number SET restores = ${restores},
      number = number + CASE WHEN restores = ${restores} THEN 1 ELSE ${jumpAfterRestore} END
    RETURNING number`;
  return last?.number ?? (yield* Effect.die(new Error("The shop has no last number.")));
});

/**
 * They bought these things, so they are no longer in their cart. It is the cart that the order was
 * made of, or that of their account if they have signed in since.
 */
const emptyCart = Effect.fnUntraced(function* ({ id, account_id, guest }: OrderRow) {
  const { sql } = yield* Database;
  const owners = sql`SELECT owner FROM shop_carts
    WHERE order_id = ${id} OR owner = ${account_id ?? guest}`;
  const bought = sql`SELECT sum(quantity) FROM shop_order_lines o WHERE o.order_id = ${id}
    AND o.variant = shop_cart_lines.variant AND o.note = shop_cart_lines.note`;
  return [
    sql<object>`DELETE FROM shop_cart_lines WHERE owner IN (${owners}) AND quantity <= (${bought})`,
    sql<object>`UPDATE shop_cart_lines SET quantity = quantity - (${bought})
      WHERE owner IN (${owners}) AND (${bought}) IS NOT NULL`,
    sql<object>`UPDATE shop_carts SET order_id = NULL, code = NULL WHERE order_id = ${id}`,
  ];
});

/** Gives the stock some things of an order, or takes them with -1. Nobody counts what has none. */
const moveStock = Effect.fnUntraced(function* (lines: readonly LineRow[], sign: 1 | -1) {
  const { sql } = yield* Database;
  return itemsIn(lines).map(
    (line) => sql<object>`UPDATE shop_variants SET stock = stock + ${sign * poolOf(line).units}
      WHERE id = ${line.variant}`,
  );
});

/**
 * The money is there or on its way, so the draft becomes an order with a number. Its things are out of
 * the stock from now on. Late money can bring the stock below zero, because others were faster: then
 * staff decide.
 */
export const placeOrder = Effect.fnUntraced(function* ({ order, lines }: Described) {
  const { sql } = yield* Database;
  const { id, code, email, name, language } = order;
  const number = yield* nextNumber;
  const now = yield* Clock.currentTimeMillis;
  yield* carryOut([
    ...(yield* emptyCart(order)),
    ...(yield* endHolds(id)),
    ...(yield* moveStock(lines, -1)),
    sql`UPDATE shop_codes SET used = used + 1 WHERE code = ${code}`,
    sql`UPDATE shop_orders SET status = 'placed', number = ${number}, placed_at = ${now},
      updated_at = ${now} WHERE id = ${id}`,
    ...writeOrderTerms(sql, { id, number, email: email ?? "", name: name ?? "", language }),
    ...countToSend(sql, id),
  ]);
  const say = forVisitors.in(yield* readerFor(language));
  yield* ask(orderMoney, "name", { order: id, title: say("order", { number: String(number) }) });
});

/** The money covers all of it. */
export const payOrder = Effect.fnUntraced(function* ({ order, lines }: Described, paidAt: number) {
  const { sql } = yield* Database;
  const { save } = yield* Events;
  const paid = { ...order, paid_at: paidAt };
  yield* carryOut([
    sql`UPDATE shop_orders SET paid_at = ${paidAt}, pay_until = NULL WHERE id = ${order.id}`,
    ...(yield* save("order.paid", { order: presentOrder(paid, lines) })),
  ]);
});

/**
 * It waits for its money until a time, and keeps its things out of the stock. The clock ends it then.
 * Without a time, the bank has it.
 */
export const awaitMoney = Effect.fnUntraced(function* ({ id }: OrderRow, until: number | null) {
  const { sql } = yield* Database;
  const jobs = yield* Jobs;
  const now = yield* Clock.currentTimeMillis;
  yield* carryOut([
    sql`UPDATE shop_orders SET paid_at = NULL, pay_until = ${until}, updated_at = ${now}
      WHERE id = ${id}`,
    ...(until === null
      ? []
      : [yield* jobs.save(closeUnpaidJob, { order: id }, { key: id, at: new Date(until) })]),
  ]);
});

/** What was sent comes back by itself, and staff say so when it does. The rest is in the stock again. */
export const cancelOrder = Effect.fnUntraced(function* (
  { order, lines }: Described,
  wasPaid: boolean,
) {
  const { sql } = yield* Database;
  const { save } = yield* Events;
  const { id, code, fulfilment_state: state } = order;
  const now = yield* Clock.currentTimeMillis;
  const isHere = state === "unsent" || state === "packed";
  const cancelled = { ...order, status: "cancelled", paid_at: order.paid_at ?? now } as const;
  yield* carryOut([
    ...(isHere ? yield* moveStock(lines, 1) : []),
    ...(isHere ? yield* dropLines(lines) : []),
    sql`UPDATE shop_codes SET used = max(0, used - 1) WHERE code = ${code}`,
    sql`UPDATE shop_orders SET status = 'cancelled', cancelled_at = ${now}, pay_until = NULL,
      updated_at = ${now} WHERE id = ${id}`,
    ...countToSend(sql, id),
    ...(wasPaid ? yield* save("order.cancelled", { order: presentOrder(cancelled, lines) }) : []),
  ]);
});

/** Nothing of these lines leaves any more, so they are worth nothing. */
const dropLines = Effect.fnUntraced(function* (lines: readonly LineRow[]) {
  const { sql } = yield* Database;
  return lines.map((line) => {
    const pool = poolOf(line);
    const { left } = drop(pool, pool.units);
    return sql<object>`UPDATE shop_order_lines SET cancelled = cancelled + ${pool.units},
      unbilled_value = ${left.value}, unbilled_taxes = ${writeTaxes(left.taxes)} WHERE id = ${line.id}`;
  });
});
