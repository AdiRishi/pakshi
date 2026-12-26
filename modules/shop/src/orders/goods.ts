import { Database, Events } from "@repo/module/runtime";
import { Goods, type Sold } from "@repo/payments";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { refuseUsedUp } from "../cart/code.ts";
import { keepStock, sellStock, thingsOf } from "../catalogue/stock.ts";
import { placeOf, whereItGoes, whereToCollect } from "./emails.ts";
import { presentOrder } from "./present.ts";
import { linesOf, orderById } from "./rows.ts";
import { countToSend } from "./to-send.ts";

/**
 * What happens to an order when something happens to its payment. The payment engine puts these
 * statements into its own batches, so an order is paid at the moment when its money is there.
 */
export const orderGoods = Layer.effect(
  Goods,
  Effect.gen(function* () {
    const services = yield* Effect.context<Database | Events>();
    const { sql } = yield* Database;
    const { save } = yield* Events;

    /** The order, as long as it is paid with this payment. */
    const isOf = ({ goods, payment }: Sold) => sql`id = ${goods} AND payment_id = ${payment}`;

    /**
     * They bought these things, so they are no longer in their cart. It is the cart that the order
     * was made of, or that of their account if they have signed in since. It comes before the
     * statement that ends the state "open", because the cart is emptied once.
     */
    const emptyCart = ({ goods }: Sold) => {
      const owners = sql`SELECT c.owner FROM shop_orders o JOIN shop_carts c
        ON c.order_id = o.id OR c.owner = coalesce(o.account_id, o.guest)
        WHERE o.id = ${goods} AND o.state = 'open'`;
      const bought = sql`SELECT quantity FROM shop_order_lines o WHERE o.order_id = ${goods}
        AND o.variant = shop_cart_lines.variant AND o.note = shop_cart_lines.note`;
      return [
        sql<object>`DELETE FROM shop_cart_lines WHERE owner IN (${owners}) AND quantity <= (${bought})`,
        sql<object>`UPDATE shop_cart_lines SET quantity = quantity - (${bought})
          WHERE owner IN (${owners}) AND EXISTS (${bought})`,
        sql<object>`UPDATE shop_carts SET order_id = NULL, code = NULL WHERE order_id = ${goods}`,
      ];
    };

    const describe = Effect.fnUntraced(function* ({ goods }: Sold) {
      const order = yield* orderById(goods);
      if (!order) return yield* Effect.die(new Error(`There is no order ${goods}.`));
      return { order, lines: (yield* linesOf([goods])).get(goods) ?? [] };
    });

    return {
      keep: Effect.fnUntraced(function* (sold, until) {
        return [
          ...(yield* keepStock(sold.goods, yield* thingsOf(sold.goods), until)),
          sql`UPDATE shop_orders SET pays_until = ${until} WHERE ${isOf(sold)}`,
        ];
      }, Effect.provideContext(services)),

      expect: (sold) =>
        Effect.succeed([
          ...emptyCart(sold),
          sql`UPDATE shop_orders SET state = 'processing' WHERE ${isOf(sold)} AND state = 'open'`,
        ]),

      deliver: Effect.fnUntraced(function* (sold, paidAt) {
        const { goods } = sold;
        const { order, lines } = yield* describe(sold);
        return [
          // The time that all of this was kept for can be over, and then somebody else may have it.
          yield* refuseUsedUp(goods, order.code),
          ...(yield* keepStock(goods, yield* thingsOf(goods), paidAt)),
          ...(yield* sellStock(goods)),
          sql`UPDATE shop_codes SET used = used + 1 WHERE code = ${order.code}`,
          ...emptyCart(sold),
          sql`UPDATE shop_orders SET state = 'paid', paid_at = ${paidAt} WHERE ${isOf(sold)}`,
          countToSend(sql, goods),
          ...(yield* save("order.paid", {
            order: presentOrder({ ...order, paid_at: paidAt }, lines, "paid"),
          })),
        ];
      }, Effect.provideContext(services)),

      release: (sold) =>
        Effect.succeed([
          sql`DELETE FROM shop_held WHERE order_id IN (SELECT id FROM shop_orders WHERE ${isOf(sold)})`,
          sql`UPDATE shop_orders SET state = 'closed' WHERE ${isOf(sold)}
            AND state IN ('open', 'processing')`,
        ]),

      cancel: Effect.fnUntraced(function* (sold) {
        const { goods } = sold;
        const { order, lines } = yield* describe(sold);
        if (order.state === "cancelled") return [];
        const now = yield* Clock.currentTimeMillis;
        return [
          // What was sent comes back by itself, and staff say so when it does.
          sql`UPDATE shop_variants AS v SET stock = stock + (SELECT sum(l.quantity - l.returned)
              FROM shop_order_lines l WHERE l.order_id = ${goods} AND l.variant = v.id)
            WHERE id IN (SELECT variant FROM shop_order_lines WHERE order_id = ${goods})
              AND EXISTS (SELECT 1 FROM shop_orders WHERE ${isOf(sold)} AND state = 'paid')`,
          sql`UPDATE shop_codes SET used = max(0, used - 1) WHERE code = ${order.code}`,
          sql`UPDATE shop_orders SET state = 'cancelled', cancelled_at = ${now}
            WHERE ${isOf(sold)}`,
          countToSend(sql, goods),
          ...(yield* save("order.cancelled", { order: presentOrder(order, lines, "cancelled") })),
        ];
      }, Effect.provideContext(services)),

      receipt: Effect.fnUntraced(function* (sold, reader) {
        const { order } = yield* describe(sold);
        return order.collects
          ? whereToCollect(yield* placeOf(order), reader)
          : whereItGoes(order.address, order.name ?? "", reader);
      }, Effect.provideContext(services)),
    };
  }),
);
