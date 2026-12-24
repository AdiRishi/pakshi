import type { Orders } from "@pakshi/order-service";
import type { Database, Invocation } from "@pakshi/runtime";
import { OrderRefund, PaidOrder } from "@repo/orders-contract";
import { and, eq, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { SaveChange } from "./changes.js";
import { digest } from "./digest.js";
import { restoration, transition } from "./lifecycle.js";
import { encodeTerms, openRecords, receipt } from "./records.js";
import { orders } from "./tables.js";

const decodePaid = Schema.decodeUnknownOption(PaidOrder);
const decodeRefund = Schema.decodeUnknownOption(OrderRefund);

/** What Payments asks for. */
export function openPlacing(database: Database["Service"], save: SaveChange): Orders["Service"] {
  const { db, run } = database;
  const { find } = openRecords(database);
  const refund = Effect.fnUntraced(function* (
    input: OrderRefund,
  ): Effect.fn.Return<void, Error, Invocation> {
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
    if (order.refundChange >= change) return;

    const { orderId, revision } = order;
    const cancel = { orderId, revision, action: "cancel" } as const;
    const cancelled = refunded === amount ? transition(order, cancel) : null;
    const saved = yield* save(order, {
      next: { ...cancelled, refunded, refundChange: change },
      restore: cancelled && restoration(order, cancel),
      // A gift card can pay for everything, and then nothing goes back through the provider.
      event: refunded > order.refunded || amount === 0 ? "refunded" : null,
    });
    // Staff may have sent the goods in the meantime, so decide again.
    if (!saved) yield* refund(input);
  });

  return {
    refund,
    fulfil: Effect.fnUntraced(function* (input) {
      const decoded = decodePaid(input);
      if (Option.isNone(decoded))
        return yield* Effect.fail(new Error("The paid amounts do not add up to an order."));
      const { terms, ...payment } = decoded.value;
      const { checkoutId, paymentId, buyer, contact, amount, currency } = payment;
      const saved = { ...payment, terms: encodeTerms(terms) };
      const hash = yield* digest("order:" + checkoutId);
      yield* run(
        db
          .insert(orders)
          .values({
            ...saved,
            orderId: "ord_" + hash.slice(0, 32),
            // D1 runs one write at a time, so no other order can read the same number.
            number: sql`(SELECT coalesce(max(number), 0) + 1 FROM orders_records)`,
            createdAt: yield* Clock.currentTimeMillis,
            revision: crypto.randomUUID(),
          })
          .onConflictDoNothing({ target: orders.checkoutId }),
      );
      const order = yield* find(
        and(
          eq(orders.checkoutId, checkoutId),
          eq(orders.paymentId, paymentId),
          eq(orders.buyer, buyer),
          eq(orders.contact, contact),
          eq(orders.amount, amount),
          eq(orders.currency, currency),
          eq(orders.terms, saved.terms),
        ),
      );
      if (!order)
        return yield* Effect.fail(new Error("This checkout already has a different order."));
      return receipt(order);
    }),
  };
}
