import { describeThing, moneyText } from "@repo/definition/values";
import type { EmailPart } from "@repo/definition/wire";
import { ask, Database, Events, readerFor, Refusal, transaction } from "@repo/module/runtime";
import { type OrderPayment, orderMoney } from "@repo/payments/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { refuseUsedUp } from "../cart/code.ts";
import { keepStock, sellStock, thingsOf } from "../catalogue/stock.ts";
import { forVisitors } from "../texts/index.ts";
import { forStaff } from "../texts/staff/index.ts";
import { carryOut } from "./carry-out.ts";
import { placeOf, whereItGoes, whereToCollect } from "./emails.ts";
import { presentOrder } from "./present.ts";
import { isPlaced, type LineRow, linesOf, orderById, type OrderRow } from "./rows.ts";
import { countToSend } from "./to-send.ts";

type Hooks = NonNullable<(typeof orderMoney)["hooks"]>;
type Told<Name extends keyof Hooks> = Hooks[Name]["input"]["Type"];

interface Described {
  readonly order: OrderRow;
  readonly lines: readonly LineRow[];
}
const describe = Effect.fnUntraced(function* (id: string) {
  const order = yield* orderById(id);
  // Nobody paid it for a month, so it was deleted.
  if (!order) return null;
  return { order, lines: (yield* linesOf([id])).get(id) ?? [] } satisfies Described;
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
const keepThings = Effect.fnUntraced(function* (id: string, { until }: OrderPayment) {
  const { sql } = yield* Database;
  yield* carryOut([
    ...(until === null ? [] : yield* keepStock(id, yield* thingsOf(id), until)),
    sql`UPDATE shop_orders SET pays_until = ${until} WHERE id = ${id}`,
  ]);
});
/** The same if the order goes on without them. */
const keepIfThere = (id: string, payment: OrderPayment) =>
  transaction(keepThings(id, payment)).pipe(Effect.catchTag("Refusal", () => Effect.void));

/** The buyer has paid, and their bank takes its time. Nobody can stop the money. */
const expectMoney = Effect.fnUntraced(function* (
  { id, state }: OrderRow,
  payment: OrderPayment,
  isNew: boolean,
) {
  const { sql } = yield* Database;
  yield* keepIfThere(id, payment);
  if (state === "processing") return;
  yield* carryOut([
    ...(isNew ? yield* emptyCart(id) : []),
    sql`UPDATE shop_orders SET state = 'processing' WHERE id = ${id}`,
  ]);
});

/** The bank said no in the end, and the buyer can try again. */
const expectNoMoney = Effect.fnUntraced(function* (id: string, payment: OrderPayment) {
  const { sql } = yield* Database;
  yield* keepIfThere(id, payment);
  yield* carryOut([sql`UPDATE shop_orders SET state = 'open' WHERE id = ${id}`]);
});

const orderIsPaid = Effect.fnUntraced(function* (
  { order, lines }: Described,
  paidAt: number,
  isNew: boolean,
) {
  const { sql } = yield* Database;
  const { save } = yield* Events;
  const { id } = order;
  yield* carryOut([
    // The time that all of this was kept for can be over, and then somebody else may have it.
    yield* refuseUsedUp(id, order.code),
    ...(yield* keepStock(id, yield* thingsOf(id), paidAt)),
    ...(yield* sellStock(id)),
    sql`UPDATE shop_codes SET used = used + 1 WHERE code = ${order.code}`,
    ...(isNew ? yield* emptyCart(id) : []),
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
    sql`UPDATE shop_orders SET state = 'open', paid_at = NULL, ready_at = NULL,
      updated_at = ${yield* Clock.currentTimeMillis} WHERE id = ${id}`,
  ]);
  yield* keepThings(id, payment);
  yield* carryOut([countToSend(sql, id)]);
});

/** Money of the buyer that is still there. An order for nothing has a payment of nothing. */
const isThere = ({ state, amount, refunded, isCancelled, isMistaken }: OrderPayment) =>
  state === "paid" && !isCancelled && !isMistaken && (amount === 0 || refunded < amount);

const cancelledAlready = new Refusal({
  code: "not_found",
  message: "This order is cancelled.",
  says: forStaff.said("order.isCancelled"),
});

/**
 * The order follows its money, inside the transaction that changes it. It is paid once the money that is
 * there covers all of it. It answers whether the site hears of that from the order.
 */
export const followMoney = Effect.fnUntraced(function* ({ order: id }: Told<"changed">) {
  const { sql } = yield* Database;
  const found = yield* describe(id);
  if (!found) return false;
  const { order, lines } = found;
  const payments = yield* ask(orderMoney, "of", { order: id });
  const there = payments.filter(isThere);
  const onItsWay = payments.find(({ state }) => state === "processing");
  const open = payments.find(({ state }) => state === "open");
  if (order.state === "closed") return false;
  if (order.state === "cancelled") return open || there.length ? yield* cancelledAlready : false;

  const arrived = there.reduce((sum, { amount, refunded }) => sum + amount - refunded, 0);
  const last = there.at(-1);
  const isCovered = last !== undefined && arrived >= order.total;
  const current = isCovered ? last : (onItsWay ?? open ?? last);
  if (current) yield* sql`UPDATE shop_orders SET payment_id = ${current.id} WHERE id = ${id}`;

  if (!isPlaced(order)) {
    // An order that waits again was in a cart long ago.
    const isNew = !payments.some(({ isMistaken }) => isMistaken);
    if (isCovered)
      yield* orderIsPaid(found, last.paidAt ?? (yield* Clock.currentTimeMillis), isNew);
    else if (onItsWay) yield* expectMoney(order, onItsWay, isNew);
    else if (open)
      yield* order.state === "processing" ? expectNoMoney(id, open) : keepThings(id, open);
    else if (!last) yield* releaseOrder(id);
    return isCovered;
  }
  if (isCovered || onItsWay) return false;
  const isWhole = order.state === "paid" && lines.every(({ returned }) => returned === 0);
  if (open) {
    if (isWhole) yield* waitAgain(found, open);
  } else if (!last && payments.some((payment) => payment.isCancelled)) yield* cancelOrder(found);
  return false;
});

/** What was in the order, and where it goes or where the buyer collects it. */
export const describeOnReceipt = Effect.fnUntraced(function* ({
  order: id,
  language,
}: Told<"receipt">) {
  const found = yield* describe(id);
  if (!found || found.order.state === "cancelled") return [];
  const { order, lines } = found;
  const reader = yield* readerFor(language);
  const say = forVisitors.in(reader);
  const money = (minorUnits: number) => moneyText(minorUnits, order.currency, reader.locale);
  const { code } = order;
  const things = lines.map((line) => {
    const thing = describeThing(line);
    return [code === null ? thing : say("withCode", { thing, code }), money(line.total)] as const;
  });
  const table: EmailPart = {
    table: [...things, [order.delivery_name ?? "", money(order.delivery)] as const],
  };
  const where = order.collects
    ? whereToCollect(yield* placeOf(order), reader)
    : whereItGoes(order.address, order.name ?? "", reader);
  return [table, ...where];
});
