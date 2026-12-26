import { orRefuse } from "@repo/data";
import { ask, Database, Events, readerFor, transaction } from "@repo/module/runtime";
import { type OrderPayment, orderMoney } from "@repo/payments/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { refuseUsedUp } from "../cart/code.ts";
import { keepStock, sellStock, thingsOf } from "../catalogue/stock.ts";
import { placeOf, whereItGoes, whereToCollect } from "./emails.ts";
import { presentOrder } from "./present.ts";
import { isPlaced, linesOf, orderById } from "./rows.ts";
import { countToSend } from "./to-send.ts";

type Hooks = NonNullable<(typeof orderMoney)["hooks"]>;
type Told<Name extends keyof Hooks> = Hooks[Name]["input"]["Type"];

type Described = Effect.Success<ReturnType<typeof describe>>;

const carryOut = Effect.fnUntraced(function* (statements: readonly Statement<object>[]) {
  yield* (yield* Database).batch(statements).pipe(Effect.catchTag("RuleBroken", orRefuse));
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

/** Keeps the things while somebody can pay for them, or refuses if others have them. */
const keepOrder = Effect.fnUntraced(function* (id: string, { until }: OrderPayment) {
  const { sql } = yield* Database;
  yield* carryOut([
    ...(until === null ? [] : yield* keepStock(id, yield* thingsOf(id), until)),
    sql`UPDATE shop_orders SET state = 'open', pays_until = ${until} WHERE id = ${id}`,
  ]);
});

/** The bank takes its time, and nobody can stop the money. So the order waits without its things too. */
const expectMoney = Effect.fnUntraced(function* (id: string, payment: OrderPayment) {
  const { sql } = yield* Database;
  yield* transaction(keepOrder(id, payment)).pipe(Effect.catchTag("Refusal", () => Effect.void));
  yield* carryOut([
    ...(yield* emptyCart(id)),
    sql`UPDATE shop_orders SET state = 'processing' WHERE id = ${id}`,
  ]);
});

const orderIsPaid = Effect.fnUntraced(function* (
  { order, lines }: Described,
  payment: OrderPayment,
) {
  const { sql } = yield* Database;
  const { save } = yield* Events;
  const { id } = order;
  const paidAt = payment.paidAt ?? (yield* Clock.currentTimeMillis);
  yield* carryOut([
    // The time that all of this was kept for can be over, and then somebody else may have it.
    yield* refuseUsedUp(id, order.code),
    ...(yield* keepStock(id, yield* thingsOf(id), paidAt)),
    ...(yield* sellStock(id)),
    sql`UPDATE shop_codes SET used = used + 1 WHERE code = ${order.code}`,
    ...(yield* emptyCart(id)),
    sql`UPDATE shop_orders SET state = 'paid', paid_at = ${paidAt} WHERE id = ${id}`,
    countToSend(sql, id),
    ...(yield* save("order.paid", {
      order: presentOrder({ ...order, paid_at: paidAt }, lines, "paid"),
    })),
  ]);
});

const releaseOrder = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  yield* carryOut([
    sql`DELETE FROM shop_held WHERE order_id = ${id}`,
    sql`UPDATE shop_orders SET state = 'closed' WHERE id = ${id}`,
  ]);
});

const cancelOrder = Effect.fnUntraced(function* ({ order, lines }: Described) {
  const { sql } = yield* Database;
  const { save } = yield* Events;
  const { id } = order;
  yield* carryOut([
    // What was sent comes back by itself, and staff say so when it does.
    sql`UPDATE shop_variants AS v SET stock = stock + (SELECT sum(l.quantity - l.returned)
        FROM shop_order_lines l WHERE l.order_id = ${id} AND l.variant = v.id)
      WHERE id IN (SELECT variant FROM shop_order_lines WHERE order_id = ${id})
        AND EXISTS (SELECT 1 FROM shop_orders WHERE id = ${id} AND state = 'paid')`,
    sql`UPDATE shop_codes SET used = max(0, used - 1) WHERE code = ${order.code}`,
    sql`UPDATE shop_orders SET state = 'cancelled',
      cancelled_at = ${yield* Clock.currentTimeMillis} WHERE id = ${id}`,
    countToSend(sql, id),
    ...(yield* save("order.cancelled", { order: presentOrder(order, lines, "cancelled") })),
  ]);
});

/** The money never came. An order that nobody has sent waits for it again, and keeps its things. */
const waitAgain = Effect.fnUntraced(function* ({ order }: Described, payment: OrderPayment) {
  const { sql } = yield* Database;
  const { id } = order;
  yield* carryOut([
    sql`UPDATE shop_variants AS v SET stock = stock + (SELECT sum(l.quantity)
        FROM shop_order_lines l WHERE l.order_id = ${id} AND l.variant = v.id)
      WHERE id IN (SELECT variant FROM shop_order_lines WHERE order_id = ${id})`,
    sql`UPDATE shop_codes SET used = max(0, used - 1) WHERE code = ${order.code}`,
    sql`UPDATE shop_orders SET paid_at = NULL, ready_at = NULL,
      updated_at = ${yield* Clock.currentTimeMillis} WHERE id = ${id}`,
  ]);
  yield* keepOrder(id, payment);
  yield* carryOut([countToSend(sql, id)]);
});

/** Money of the buyer that is still there. An order for nothing has a payment of nothing. */
const isThere = ({ state, amount, refunded, isCancelled, isMistaken }: OrderPayment) =>
  state === "paid" && !isCancelled && !isMistaken && (amount === 0 || refunded < amount);

/** The order follows its money, inside the transaction that changes it. */
export const followMoney = Effect.fnUntraced(function* ({ order: id }: Told<"changed">) {
  const { sql } = yield* Database;
  const payments = yield* ask(orderMoney, "of", { order: id });
  const paid = payments.find(isThere);
  const onItsWay = payments.find(({ state }) => state === "processing");
  const open = payments.find(({ state }) => state === "open");
  const now = paid ?? onItsWay ?? open;
  if (now) yield* sql`UPDATE shop_orders SET payment_id = ${now.id} WHERE id = ${id}`;

  const found = yield* describe(id);
  const { order, lines } = found;
  if (order.state === "open" || order.state === "processing") {
    if (paid) return yield* orderIsPaid(found, paid);
    if (onItsWay) return yield* expectMoney(id, onItsWay);
    return yield* open ? keepOrder(id, open) : releaseOrder(id);
  }
  if (!isPlaced(order) || order.state === "cancelled" || paid || onItsWay) return;
  const isWhole = order.state === "paid" && lines.every(({ returned }) => returned === 0);
  if (open) return yield* isWhole ? waitAgain(found, open) : Effect.void;
  if (payments.some(({ isCancelled }) => isCancelled)) yield* cancelOrder(found);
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
