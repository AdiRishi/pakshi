import { orRefuse } from "@repo/data";
import { Database, Events, readerFor } from "@repo/module/runtime";
import type { payments } from "@repo/payments/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { refuseUsedUp } from "../cart/code.ts";
import { keepStock, sellStock, thingsOf } from "../catalogue/stock.ts";
import { placeOf, whereItGoes, whereToCollect } from "./emails.ts";
import { presentOrder } from "./present.ts";
import { linesOf, orderById } from "./rows.ts";
import { countToSend } from "./to-send.ts";

type Hooks = NonNullable<(typeof payments)["hooks"]>;
/** What payments tell of an order, inside the transaction that changes its payment. */
type Told<Name extends keyof Hooks> = Hooks[Name]["input"]["Type"];

const carryOut = Effect.fnUntraced(function* (statements: readonly Statement<object>[]) {
  yield* (yield* Database).batch(statements).pipe(Effect.catchTag("RuleBroken", orRefuse));
});

/** The order, as long as it is paid with this payment. */
const thisOrder = Effect.fnUntraced(function* ({ order, payment }: Told<"expected">) {
  const { sql } = yield* Database;
  return sql`id = ${order} AND payment_id = ${payment}`;
});

const describe = Effect.fnUntraced(function* (id: string) {
  const order = yield* orderById(id);
  if (!order) return yield* Effect.die(new Error(`There is no order ${id}.`));
  return { order, lines: (yield* linesOf([id])).get(id) ?? [] };
});

/**
 * They bought these things, so they are no longer in their cart. It is the cart that the order was
 * made of, or that of their account if they have signed in since. It comes before the statement that
 * ends the state "open", because the cart is emptied once.
 */
const emptyCart = Effect.fnUntraced(function* (order: string) {
  const { sql } = yield* Database;
  const owners = sql`SELECT c.owner FROM shop_orders o JOIN shop_carts c
    ON c.order_id = o.id OR c.owner = coalesce(o.account_id, o.guest)
    WHERE o.id = ${order} AND o.state = 'open'`;
  const bought = sql`SELECT quantity FROM shop_order_lines o WHERE o.order_id = ${order}
    AND o.variant = shop_cart_lines.variant AND o.note = shop_cart_lines.note`;
  return [
    sql<object>`DELETE FROM shop_cart_lines WHERE owner IN (${owners}) AND quantity <= (${bought})`,
    sql<object>`UPDATE shop_cart_lines SET quantity = quantity - (${bought})
      WHERE owner IN (${owners}) AND EXISTS (${bought})`,
    sql<object>`UPDATE shop_carts SET order_id = NULL, code = NULL WHERE order_id = ${order}`,
  ];
});

export const keepOrder = Effect.fnUntraced(function* (told: Told<"kept">) {
  const { sql } = yield* Database;
  const { order, until } = told;
  yield* carryOut([
    ...(yield* keepStock(order, yield* thingsOf(order), until)),
    sql`UPDATE shop_orders SET pays_until = ${until} WHERE ${yield* thisOrder(told)}`,
  ]);
});

export const expectMoney = Effect.fnUntraced(function* (told: Told<"expected">) {
  const { sql } = yield* Database;
  yield* carryOut([
    ...(yield* emptyCart(told.order)),
    sql`UPDATE shop_orders SET state = 'processing'
      WHERE ${yield* thisOrder(told)} AND state = 'open'`,
  ]);
});

export const orderIsPaid = Effect.fnUntraced(function* (told: Told<"paid">) {
  const { sql } = yield* Database;
  const { save } = yield* Events;
  const { order: id, paidAt } = told;
  const { order, lines } = yield* describe(id);
  yield* carryOut([
    // The time that all of this was kept for can be over, and then somebody else may have it.
    yield* refuseUsedUp(id, order.code),
    ...(yield* keepStock(id, yield* thingsOf(id), paidAt)),
    ...(yield* sellStock(id)),
    sql`UPDATE shop_codes SET used = used + 1 WHERE code = ${order.code}`,
    ...(yield* emptyCart(id)),
    sql`UPDATE shop_orders SET state = 'paid', paid_at = ${paidAt} WHERE ${yield* thisOrder(told)}`,
    countToSend(sql, id),
    ...(yield* save("order.paid", {
      order: presentOrder({ ...order, paid_at: paidAt }, lines, "paid"),
    })),
  ]);
});

export const releaseOrder = Effect.fnUntraced(function* (told: Told<"released">) {
  const { sql } = yield* Database;
  const it = yield* thisOrder(told);
  yield* carryOut([
    sql`DELETE FROM shop_held WHERE order_id IN (SELECT id FROM shop_orders WHERE ${it})`,
    sql`UPDATE shop_orders SET state = 'closed' WHERE ${it} AND state IN ('open', 'processing')`,
  ]);
});

export const orderIsCancelled = Effect.fnUntraced(function* (told: Told<"cancelled">) {
  const { sql } = yield* Database;
  const { save } = yield* Events;
  const { order: id } = told;
  const { order, lines } = yield* describe(id);
  if (order.state === "cancelled") return;
  const it = yield* thisOrder(told);
  yield* carryOut([
    // What was sent comes back by itself, and staff say so when it does.
    sql`UPDATE shop_variants AS v SET stock = stock + (SELECT sum(l.quantity - l.returned)
        FROM shop_order_lines l WHERE l.order_id = ${id} AND l.variant = v.id)
      WHERE id IN (SELECT variant FROM shop_order_lines WHERE order_id = ${id})
        AND EXISTS (SELECT 1 FROM shop_orders WHERE ${it} AND state = 'paid')`,
    sql`UPDATE shop_codes SET used = max(0, used - 1) WHERE code = ${order.code}`,
    sql`UPDATE shop_orders SET state = 'cancelled',
      cancelled_at = ${yield* Clock.currentTimeMillis} WHERE ${it}`,
    countToSend(sql, id),
    ...(yield* save("order.cancelled", { order: presentOrder(order, lines, "cancelled") })),
  ]);
});

/** The money never came. An order that nobody has sent waits for it again, and keeps its things. */
export const orderIsOwed = Effect.fnUntraced(function* (told: Told<"owed">) {
  const { sql } = yield* Database;
  const { order: id, payment, instead, until } = told;
  const { order, lines } = yield* describe(id);
  if (order.state !== "paid" || order.payment_id !== payment) return false;
  if (lines.some(({ returned }) => returned > 0)) return false;
  yield* carryOut([
    sql`UPDATE shop_variants AS v SET stock = stock + (SELECT sum(l.quantity)
        FROM shop_order_lines l WHERE l.order_id = ${id} AND l.variant = v.id)
      WHERE id IN (SELECT variant FROM shop_order_lines WHERE order_id = ${id})`,
    sql`UPDATE shop_codes SET used = max(0, used - 1) WHERE code = ${order.code}`,
    sql`UPDATE shop_orders SET state = 'open', payment_id = ${instead}, paid_at = NULL,
      ready_at = NULL, pays_until = ${until}, updated_at = ${yield* Clock.currentTimeMillis}
      WHERE id = ${id}`,
    countToSend(sql, id),
    ...(yield* keepStock(id, yield* thingsOf(id), until)),
  ]);
  return true;
});

/** Where the things go, or where the buyer collects them. */
export const whereOnReceipt = Effect.fnUntraced(function* ({
  order: id,
  language,
}: Told<"receipt">) {
  const { order } = yield* describe(id);
  const reader = yield* readerFor(language);
  return order.collects
    ? whereToCollect(yield* placeOf(order), reader)
    : whereItGoes(order.address, order.name ?? "", reader);
});
