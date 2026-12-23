import {
  Order,
  OrderChange,
  OrderRefund,
  StockRestoration,
  type OrderUpdate,
  type StaffOrder,
} from "@repo/orders-contract";
import { Clock, Effect, Option, Schema } from "effect";

import { transition, restoration } from "./lifecycle.js";
import { find, type Database } from "./store.js";

export type RestoreStock = (request: StockRestoration) => Effect.Effect<void, string>;

const decodeChange = Schema.decodeUnknownOption(OrderChange, { onExcessProperty: "error" });
const decodeRefund = Schema.decodeUnknownOption(OrderRefund);
const encodeChange = Schema.encodeSync(Schema.fromJsonString(OrderChange));
const encodeReturned = Schema.encodeSync(Schema.fromJsonString(Order.fields.returned));
const restore = Schema.fromJsonString(StockRestoration);
const encodeRestore = Schema.encodeSync(Schema.NullOr(restore));
const beforeHandover = "status IN ('placed', 'packed')";
const pending = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      revision: Schema.String,
      restore,
    }),
  ),
);

export function changes(db: Database, restoreStock?: RestoreStock) {
  const drain = Effect.fnUntraced(function* (orderId?: string) {
    if (!restoreStock) return;
    const now = yield* Clock.currentTimeMillis;
    const rows = yield* Effect.promise(() =>
      db
        .prepare(`UPDATE orders_actions SET due_at = ?1 + 30000 WHERE rowid IN (
        SELECT rowid FROM orders_actions WHERE restore IS NOT NULL AND restored_at IS NULL
          AND due_at <= ?1 AND (?2 IS NULL OR order_id = ?2)
        ORDER BY due_at, rowid LIMIT 10
      ) RETURNING revision, restore`)
        .bind(now, orderId ?? null)
        .all(),
    );
    for (const item of pending(rows.results)) {
      if (yield* Effect.isSuccess(restoreStock(item.restore))) {
        yield* Effect.promise(() =>
          db
            .prepare(`UPDATE orders_actions SET restored_at = ?
          WHERE order_id = ? AND revision = ?`)
            .bind(now, item.restore.orderId, item.revision)
            .run(),
        );
      }
    }
  });

  function request(order: StaffOrder, change: OrderChange) {
    return restoreStock ? encodeRestore(restoration(order, change)) : null;
  }

  const update = Effect.fnUntraced(function* (input: OrderChange): Effect.fn.Return<OrderUpdate> {
    const decoded = decodeChange(input);
    if (Option.isNone(decoded)) return { status: "invalid" };
    const change = decoded.value;
    const { orderId, revision } = change;
    const order = yield* Effect.promise(() => find(db, { orderId }));
    if (!order) return { status: "missing" };
    const command = encodeChange(change);
    if (order.revision === revision) {
      const next = transition(order, change);
      if (!next) return { status: "invalid" };
      yield* Effect.promise(() =>
        db.batch([
          db
            .prepare(`INSERT INTO orders_actions (order_id, revision, command, restore)
          SELECT order_id, revision, ?, ? FROM orders WHERE order_id = ? AND revision = ?`)
            .bind(command, request(order, change), orderId, revision),
          db
            .prepare(`UPDATE orders SET status = ?, tracking = ?, returned = ?, revision = ?
          WHERE order_id = ? AND revision = ?`)
            .bind(
              next.status,
              next.tracking,
              encodeReturned(next.returned),
              crypto.randomUUID(),
              orderId,
              revision,
            ),
        ]),
      );
    }
    const accepted = yield* Effect.promise(() =>
      db
        .prepare(`SELECT 1 FROM orders_actions
      WHERE order_id = ? AND revision = ? AND command = ?`)
        .bind(orderId, revision, command)
        .first(),
    );
    if (!accepted) return { status: "conflict" };
    if (change.action === "cancel" || change.action === "return") yield* drain(orderId);
    const current = yield* Effect.promise(() => find(db, { orderId }));
    return current ? { status: "updated", order: current } : { status: "missing" };
  });

  const onRefund = Effect.fnUntraced(function* (input: OrderRefund) {
    const decoded = decodeRefund(input);
    if (Option.isNone(decoded)) return yield* Effect.fail("invalid" as const);
    const { checkoutId, paymentId, buyer, amount, currency, refundId, refunded } = decoded.value;
    const order = yield* Effect.promise(() => find(db, { checkoutId }));
    if (!order) return yield* Effect.fail("missing" as const);
    if (
      order.paymentId !== paymentId ||
      order.buyer !== buyer ||
      order.amount !== amount ||
      order.currency !== currency
    )
      return yield* Effect.fail("conflict" as const);

    const { orderId, revision } = order;
    const writes = [
      db
        .prepare(`INSERT INTO orders_refunds (order_id, refund_id, refunded) VALUES (?, ?, ?)
        ON CONFLICT(order_id, refund_id) DO UPDATE SET refunded = excluded.refunded
        WHERE excluded.refunded > orders_refunds.refunded`)
        .bind(orderId, refundId, refunded),
    ];
    // Dispatch may have won since the payment check. Decide whether goods are
    // still in hand in the same batch that records the verified total.
    if (refunded === amount && restoreStock) {
      writes.push(
        db
          .prepare(`INSERT INTO orders_actions (order_id, revision, restore)
        SELECT order_id, revision, ? FROM orders WHERE order_id = ? AND ${beforeHandover}`)
          .bind(request(order, { orderId, revision, action: "cancel" }), orderId),
      );
    }
    writes.push(
      db
        .prepare(`UPDATE orders SET refunded = ?1, revision = ?2,
      status = CASE WHEN ?1 = amount AND ${beforeHandover} THEN 'cancelled' ELSE status END
      WHERE order_id = ?3 AND (refunded < ?1 OR (amount = 0 AND ${beforeHandover}))`)
        .bind(refunded, crypto.randomUUID(), orderId),
    );
    yield* Effect.promise(() => db.batch(writes));
    if (refunded === amount) yield* drain(orderId);
  });

  return { update, drain, onRefund };
}
