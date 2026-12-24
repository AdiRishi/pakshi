import type { Orders } from "@pakshi/order-service";
import type { Database, Jobs, Statement } from "@pakshi/runtime";
import { OrderRefund, PaidOrder } from "@repo/orders-contract";
import { and, eq, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { digest } from "./digest.js";
import { restoration } from "./lifecycle.js";
import { encodeTerms, openRecords } from "./records.js";
import { encodeRestoration, saveRestock } from "./restock.js";
import { actions, orders } from "./tables.js";

const decodePaid = Schema.decodeUnknownOption(PaidOrder);
const decodeRefund = Schema.decodeUnknownOption(OrderRefund);
const beforeHandover = sql`status IN ('placed', 'packed')`;

/** What Payments asks for. */
export function openPlacing(
  database: Database["Service"],
  jobs: Jobs["Service"],
): Orders["Service"] {
  const { db, batch } = database;
  const { find } = openRecords(database);
  return {
    fulfil: Effect.fnUntraced(function* (input) {
      const decoded = decodePaid(input);
      if (Option.isNone(decoded))
        return yield* Effect.fail(new Error("The paid amounts do not add up to an order."));
      const { checkoutId, paymentId, buyer, amount, currency } = decoded.value;
      const terms = encodeTerms(decoded.value.terms);
      const hash = yield* digest("order:" + checkoutId);
      const [, match] = yield* batch([
        db
          .insert(orders)
          .values({
            orderId: "ord_" + hash.slice(0, 32),
            checkoutId,
            paymentId,
            buyer,
            amount,
            currency,
            terms,
            createdAt: yield* Clock.currentTimeMillis,
            revision: crypto.randomUUID(),
          })
          .onConflictDoNothing({ target: orders.checkoutId }),
        db
          .select({ orderId: orders.orderId })
          .from(orders)
          .where(
            and(
              eq(orders.checkoutId, checkoutId),
              eq(orders.paymentId, paymentId),
              eq(orders.buyer, buyer),
              eq(orders.amount, amount),
              eq(orders.currency, currency),
              eq(orders.terms, terms),
            ),
          ),
      ]);
      if (!match.length)
        return yield* Effect.fail(new Error("This checkout already has a different order."));
    }),

    refund: Effect.fnUntraced(function* (input) {
      const decoded = decodeRefund(input);
      if (Option.isNone(decoded)) return yield* Effect.fail(new Error("Invalid refund."));
      const { checkoutId, paymentId, buyer, amount, currency, refunded, change } = decoded.value;
      const order = yield* find(eq(orders.checkoutId, checkoutId));
      if (!order) return yield* Effect.fail(new Error("This checkout has no order yet."));
      if (
        order.paymentId !== paymentId ||
        order.buyer !== buyer ||
        order.amount !== amount ||
        order.currency !== currency
      )
        return yield* Effect.fail(new Error("The refund belongs to a different payment."));

      const { orderId, revision } = order;
      const before: Statement[] = [];
      // Dispatch may have won since the payment check. Decide whether goods are
      // still in hand in the same batch that records the verified total.
      if (refunded === amount) {
        const back = restoration(order, { orderId, revision, action: "cancel" });
        before.push(
          db.run(sql`INSERT INTO ${actions} (order_id, revision, restore)
            SELECT order_id, revision, ${back && encodeRestoration(back)} FROM ${orders}
            WHERE order_id = ${orderId} AND refund_change < ${change} AND ${beforeHandover}`),
        );
        if (back) before.push(yield* saveRestock(jobs, orderId));
      }
      const total = db.run(sql`UPDATE ${orders} SET refunded = ${refunded},
          revision = ${crypto.randomUUID()}, refund_change = ${change},
          status = CASE WHEN ${refunded} = amount AND ${beforeHandover} THEN 'cancelled'
            ELSE status END
        WHERE order_id = ${orderId} AND refund_change < ${change}`);
      const [first, ...others] = [...before, total] as const;
      yield* batch([first, ...others]);
    }),
  };
}
