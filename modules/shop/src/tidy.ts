import { day } from "@repo/definition/time";
import { call } from "@repo/module/contract";
import { Database, letOthersIn, rowsOf } from "@repo/module/runtime";
import { forgetUnpaid } from "@repo/payments";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { refreshNew } from "./catalogue/terms.ts";
import { closeUnpaidAt } from "./orders/close-unpaid.ts";
import { forgetBegun, readBegun } from "./orders/forget-begun.ts";

const keepCarts = 30 * day;
const atOnce = 100;

export const tidyJob = call("shop.tidy", { input: {}, output: Schema.Void });

const readGoods = rowsOf(Schema.Struct({ goods: Schema.String }));
const readOrderIds = rowsOf(Schema.Struct({ id: Schema.String }));

/**
 * Forgets carts that nobody touched for a month, and with whose they were, drafts and orders that nobody
 * paid. One that waits for its money stays.
 */
export const tidy = Effect.fn("shop.tidy")(function* () {
  const { sql, batch } = yield* Database;
  yield* refreshNew;
  const now = yield* Clock.currentTimeMillis;
  const before = now - keepCarts;
  yield* batch([
    sql`DELETE FROM shop_cart_lines WHERE owner IN
      (SELECT owner FROM shop_carts WHERE updated_at < ${before})`,
    sql`DELETE FROM shop_carts WHERE updated_at < ${before}`,
    // Nobody chose one of these offers.
    sql`DELETE FROM shop_bookings WHERE state = 'offered' AND at < ${now - day}`,
  ]);
  // Each has a job of its own at its last day. This finds what a restore or a crash left behind.
  const late = yield* readOrderIds(sql`SELECT id FROM shop_orders WHERE status = 'placed'
    AND paid_at IS NULL AND pay_until <= ${now} AND fulfilment_state = 'unsent' LIMIT ${atOnce}`);
  yield* batch(yield* Effect.forEach(late, ({ id }) => closeUnpaidAt(id, now)));

  // The bank could still answer about these when their orders went.
  const orphans = yield* readGoods(sql`SELECT goods FROM payments WHERE state = 'closed'
    AND goods IS NOT NULL AND NOT EXISTS (SELECT 1 FROM shop_orders WHERE id = goods)`);
  yield* forgetUnpaid(orphans.map(({ goods }) => goods));

  // A corrected payment can leave a cancelled order unpaid even after a parcel left.
  // Its parcel still accounts for stock that was sent or came back damaged. An approved refund
  // belongs to an issued credit note, even if the payment turned out to be a mistake.
  for (;;) {
    const old = yield* readBegun(sql`SELECT id, payment_id FROM shop_orders
      WHERE paid_at IS NULL AND released_at IS NULL AND status <> 'placed'
        AND updated_at < ${before}
        AND NOT EXISTS (SELECT 1 FROM shop_claims WHERE replacement = shop_orders.id)
        AND NOT EXISTS (SELECT 1 FROM shop_refunds WHERE order_id = shop_orders.id)
        AND NOT EXISTS (SELECT 1 FROM shop_order_allocations a JOIN payments p ON p.id=a.payment
          WHERE a.order_id=shop_orders.id AND p.mistaken=0)
        AND NOT EXISTS (SELECT 1 FROM shop_parcels WHERE order_id = shop_orders.id AND state <> 'packed')
      ORDER BY updated_at LIMIT ${atOnce}`);
    yield* forgetBegun(old);
    if (old.length < atOnce) return;
    yield* letOthersIn;
  }
});
