import { accounts } from "@repo/accounts/contract";
import { ask, Database, Events, readerFor } from "@repo/module/runtime";
import { orderMoney } from "@repo/payments/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { drop } from "../rules/books.ts";
import { forVisitors } from "../texts/index.ts";
import { carryOut } from "./carry-out.ts";
import { closeUnpaidAt } from "./close-unpaid.ts";
import { endHolds } from "./holds.ts";
import { countParcels, hasLeft, type ParcelRow } from "./parcels.ts";
import { presentOrder } from "./present.ts";
import { hereOf, itemsIn, type LineRow, type OrderRow, poolOf, writeTaxes } from "./rows.ts";
import { writeOrderTerms } from "./terms.ts";

/*
 * What can happen to an order. Each step runs in the transaction of whoever takes it, which has read the
 * order in the same transaction.
 */

export interface Described {
  readonly order: OrderRow;
  readonly lines: readonly LineRow[];
  readonly parcels: readonly ParcelRow[];
}

/** Buyers can have numbers that an older database, put back from a backup, doesn't know of. */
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

/** Gives the stock what hasn't left of an order, or takes it with -1. Nobody counts what has none. */
const moveStock = Effect.fnUntraced(function* (lines: readonly LineRow[], sign: 1 | -1) {
  const { sql } = yield* Database;
  return itemsIn(lines).map(
    (line) => sql<object>`UPDATE shop_variants SET stock = stock + ${sign * hereOf(line)}
      WHERE id = ${line.variant}`,
  );
});

/** Whoever is signed in, or else whom the site knows by the address, or somebody new. */
export const personOf = Effect.fnUntraced(function* ({
  account_id: account,
  email,
  name,
  phone,
  language,
}: Pick<OrderRow, "account_id" | "email" | "name" | "phone" | "language">) {
  if (account !== null) return account;
  return (yield* ask(accounts, "find_or_add", { email, name, phone, language })).id;
});

/**
 * The money is there or on its way, so the draft becomes an order with a number. Its things are out of
 * the stock from now on. Late money can bring the stock below zero, because others were faster: then
 * staff decide.
 */
export const placeOrder = Effect.fnUntraced(function* ({ order, lines }: Described) {
  const { sql } = yield* Database;
  const { id, code, email, name, phone, language } = order;
  const number = yield* nextNumber;
  const person = yield* personOf(order);
  const now = yield* Clock.currentTimeMillis;
  yield* carryOut([
    ...(yield* emptyCart(order)),
    ...(yield* endHolds(id)),
    ...(yield* moveStock(lines, -1)),
    sql`UPDATE shop_codes SET used = used + 1 WHERE code = ${code}`,
    sql`UPDATE shop_orders SET status = 'placed', number = ${number}, placed_at = ${now},
      person_id = ${person}, updated_at = ${now} WHERE id = ${id}`,
    ...writeOrderTerms(sql, { id, number, email: email ?? "", name: name ?? "", phone, language }),
    ...countParcels(sql, id),
  ]);
  const say = forVisitors.in(yield* readerFor(language));
  yield* ask(orderMoney, "name", { order: id, title: say("order", { number: String(number) }) });
});

/** The money covers all of it. */
export const payOrder = Effect.fnUntraced(function* (
  { order, lines, parcels }: Described,
  paidAt: number,
) {
  const { sql } = yield* Database;
  const { save } = yield* Events;
  const paid = { ...order, paid_at: paidAt };
  yield* carryOut([
    sql`UPDATE shop_orders SET paid_at = ${paidAt}, pay_until = NULL WHERE id = ${order.id}`,
    ...(yield* save("order.paid", { order: presentOrder(paid, lines, parcels) })),
  ]);
});

/**
 * It waits for its money until a time, and keeps its things out of the stock. The clock ends it then.
 * Without a time, the bank has it.
 */
export const awaitMoney = Effect.fnUntraced(function* ({ id }: OrderRow, until: number | null) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  yield* carryOut([
    sql`UPDATE shop_orders SET paid_at = NULL, pay_until = ${until}, updated_at = ${now}
      WHERE id = ${id}`,
    ...(until === null ? [] : [yield* closeUnpaidAt(id, until)]),
  ]);
});

/** What has left comes back by itself, and staff say so when it does. The rest is in the stock again. */
export const cancelOrder = Effect.fnUntraced(function* (
  { order, lines, parcels }: Described,
  wasPaid: boolean,
) {
  const { sql } = yield* Database;
  const { save } = yield* Events;
  const { id, code } = order;
  const now = yield* Clock.currentTimeMillis;
  const cancelled = { ...order, status: "cancelled" } as const;
  const ended = lines.map((line) => ({ ...line, cancelled: line.cancelled + hereOf(line) }));
  yield* carryOut([
    ...(yield* moveStock(lines, 1)),
    ...(yield* dropLines(parcels.some(hasLeft) ? itemsIn(lines) : lines)),
    sql`UPDATE shop_codes SET used = max(0, used - 1) WHERE code = ${code}`,
    sql`UPDATE shop_orders SET status = 'cancelled', cancelled_at = ${now}, pay_until = NULL,
      updated_at = ${now} WHERE id = ${id}`,
    ...countParcels(sql, id),
    ...(wasPaid
      ? yield* save("order.cancelled", { order: presentOrder(cancelled, ended, parcels) })
      : []),
  ]);
});

/** What is still here of these lines never leaves, so it is worth nothing any more. */
const dropLines = Effect.fnUntraced(function* (lines: readonly LineRow[]) {
  const { sql } = yield* Database;
  return lines.map((line) => {
    const here = hereOf(line);
    const { left } = drop(poolOf(line), here);
    return sql<object>`UPDATE shop_order_lines SET cancelled = cancelled + ${here},
      unbilled_value = ${left.value}, unbilled_taxes = ${writeTaxes(left.taxes)} WHERE id = ${line.id}`;
  });
});
