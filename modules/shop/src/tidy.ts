import { call } from "@repo/module/contract";
import { Database, forgetThings, letOthersIn } from "@repo/module/runtime";
import { closeUnpaid, forgetUnpaid } from "@repo/payments";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { refreshNew } from "./catalogue/terms.ts";
import { closeUnpaidAt } from "./orders/close-unpaid.ts";

const day = 86_400_000;
const keepCarts = 30 * day;
const atOnce = 100;

export const tidyJob = call("shop.tidy", { input: {}, output: Schema.Void });

interface Old {
  readonly id: string;
  readonly payment_id: string | null;
}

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
  ]);
  // Each has a job of its own at its last day. This finds what a restore or a crash left behind.
  const late = yield* sql<{ id: string }>`SELECT id FROM shop_orders WHERE status = 'placed'
    AND paid_at IS NULL AND pay_until <= ${now} AND fulfilment_state = 'unsent' LIMIT ${atOnce}`;
  yield* batch(yield* Effect.forEach(late, ({ id }) => closeUnpaidAt(id, now)));

  for (;;) {
    const old = yield* sql<Old>`SELECT id, payment_id FROM shop_orders
      WHERE paid_at IS NULL AND status <> 'placed' AND updated_at < ${before}
      ORDER BY updated_at LIMIT ${atOnce}`;
    // Nobody can pay it from now on.
    for (const { payment_id: payment } of old) if (payment !== null) yield* closeUnpaid(payment);
    const ids = old.map(({ id }) => id);
    yield* forgetUnpaid(ids);
    const theirs = sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;
    yield* batch([
      ...(yield* forgetThings({
        kind: "order",
        ids: sql`SELECT id FROM shop_orders WHERE id IN ${theirs} AND status <> 'placed'`,
      })),
      // One that was paid at this moment stays, with everything that belongs to it.
      sql`DELETE FROM shop_orders WHERE id IN ${theirs} AND status <> 'placed'`,
      sql`DELETE FROM shop_parcel_lines WHERE parcel_id IN (SELECT id FROM shop_parcels
        WHERE order_id IN ${theirs} AND order_id NOT IN (SELECT id FROM shop_orders))`,
      ...["shop_order_lines", "shop_order_terms", "shop_holds", "shop_parcels", "shop_returns"].map(
        (table) => sql`DELETE FROM ${sql(table)} WHERE order_id IN ${theirs}
          AND order_id NOT IN (SELECT id FROM shop_orders)`,
      ),
    ]);
    if (old.length < atOnce) return;
    yield* letOthersIn;
  }
});
