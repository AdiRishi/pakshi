import { Quote, QuoteLine } from "@repo/quotes";
import { Clock, Effect, Exit, Schema } from "effect";

import { leaseMillis, type Database } from "./checkouts.js";

const { variantId, quantity } = QuoteLine.fields;
const Paid = Schema.Struct({
  checkoutId: Schema.NonEmptyString,
  buyer: Schema.NonEmptyString,
  recipientId: Schema.NullOr(Schema.NonEmptyString),
  resources: Schema.Array(Schema.NonEmptyString),
  items: Schema.Array(
    Schema.Union([
      Schema.Struct({ offer: variantId, quantity }),
      Schema.Struct({ variantId, quantity }),
    ]),
  ),
  amount: Quote.fields.amount,
  currency: Quote.fields.currency,
});
export type CheckoutPaid = typeof Paid.Type;
export type PaidEvents = ReturnType<typeof paidEvents>;
/**
 * Saves the work that follows a sale. To save it once, run `withdrawPaidEvent` with the checkout's
 * ID in the same batch. Payments repeats the call until it succeeds.
 */
export type EnqueuePaid = (checkout: CheckoutPaid) => Effect.Effect<void, string>;

/** Takes the checkout's ID as its last value. */
export const withdrawPaidEvent = "DELETE FROM payments_paid_events WHERE checkout_id = ";

const payload = Schema.fromJsonString(Paid);
const encode = Schema.encodeSync(payload);
const decode = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ event: payload })));

export function paidEvents(db: Database, enqueue?: EnqueuePaid) {
  const initialize = () =>
    Effect.asVoid(
      Effect.promise(() =>
        db.batch([
          db.prepare(`CREATE TABLE IF NOT EXISTS payments_paid_events (
          checkout_id TEXT PRIMARY KEY REFERENCES payments_checkouts(checkout_id),
          event TEXT NOT NULL,
          due_at INTEGER NOT NULL DEFAULT 0
        ) STRICT`),
          db.prepare(
            "CREATE INDEX IF NOT EXISTS payments_events_due ON payments_paid_events(due_at)",
          ),
        ]),
      ),
    );

  const save = (event: CheckoutPaid) =>
    enqueue
      ? Effect.asVoid(
          Effect.promise(() =>
            db
              .prepare(`INSERT INTO payments_paid_events(checkout_id, event)
        VALUES (?, ?) ON CONFLICT DO NOTHING`)
              .bind(event.checkoutId, encode(event))
              .run(),
          ),
        )
      : Effect.void;

  const withdraw = (checkoutId: string) =>
    Effect.asVoid(
      Effect.promise(() =>
        db
          .prepare(withdrawPaidEvent + "?")
          .bind(checkoutId)
          .run(),
      ),
    );

  /** Lets the next drain try, so that visits which cannot announce never hold an event back. */
  const release = (checkoutId: string, now: number) =>
    Effect.asVoid(
      Effect.promise(() =>
        db
          .prepare("UPDATE payments_paid_events SET due_at = ? WHERE checkout_id = ?")
          .bind(now, checkoutId)
          .run(),
      ),
    );

  const drain = Effect.fnUntraced(function* () {
    if (!enqueue) return;
    const now = yield* Clock.currentTimeMillis;
    const rows = yield* Effect.promise(() =>
      db
        .prepare(`UPDATE payments_paid_events SET due_at = ?1 + ?2 WHERE rowid IN (
        SELECT rowid FROM payments_paid_events WHERE due_at <= ?1 ORDER BY due_at, rowid LIMIT 10
      ) RETURNING event`)
        .bind(now, leaseMillis)
        .all(),
    );
    for (const { event } of decode(rows.results)) {
      const { checkoutId } = event;
      const result = yield* Effect.exit(Effect.suspend(() => enqueue(event)));
      if (Exit.isSuccess(result)) yield* withdraw(checkoutId);
      else yield* release(checkoutId, now);
    }
  });

  return { initialize, save, withdraw, drain };
}
