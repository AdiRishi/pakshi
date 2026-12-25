import { forgetUnpaid, startRefund } from "@repo/payments/runtime";
import { Database } from "@repo/runtime";
import { call } from "@repo/runtime/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const day = 86_400_000;
const keepCarts = 30 * day;
const atOnce = 100;

export const tidyJob = call("shop.tidy", { input: {}, output: Schema.Void });

interface Old {
  readonly id: string;
  readonly state: string;
  readonly payment_id: string | null;
}

/** Forgets carts that nobody touched for a month, and orders that nobody paid, with whose they were. */
export const tidy = Effect.fn("shop.tidy")(function* () {
  const { sql, batch } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const before = now - keepCarts;
  yield* batch([
    sql`DELETE FROM shop_cart_lines WHERE owner IN
      (SELECT owner FROM shop_carts WHERE updated_at < ${before})`,
    sql`DELETE FROM shop_carts WHERE updated_at < ${before}`,
    sql`DELETE FROM shop_held WHERE until < ${now - day}`,
  ]);

  for (;;) {
    const old = yield* sql<Old>`SELECT id, state, payment_id FROM shop_orders
      WHERE paid_at IS NULL AND updated_at < ${before} AND state <> 'processing'
      ORDER BY updated_at LIMIT ${atOnce}`;
    // Nobody can pay it from now on. The engine closes it, and with it the order.
    for (const { state, payment_id: payment } of old)
      if (state === "open" && payment !== null)
        yield* startRefund({
          target: { payment },
          amount: null,
          keep: false,
          once: null,
          why: "Nobody came back for the order.",
        });
    const ids = old.map(({ id }) => id);
    yield* forgetUnpaid(ids);
    const theirs = sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;
    yield* batch([
      ...["shop_order_lines", "shop_order_terms", "shop_held"].map(
        (table) => sql`DELETE FROM ${sql(table)} WHERE order_id IN ${theirs}`,
      ),
      // One that was paid at this moment stays.
      sql`DELETE FROM shop_orders WHERE id IN ${theirs} AND paid_at IS NULL`,
    ]);
    if (old.length < atOnce) return;
  }
});
