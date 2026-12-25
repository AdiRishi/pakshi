import { startRefund } from "@repo/payments/runtime";
import { Call, Database, Jobs, staffRefusal } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { StaffInput } from "../contract/staff.ts";
import { sentJob } from "../orders/tell-buyer.ts";
import { countToSend } from "../orders/to-send.ts";
import { placedOrder } from "./orders.ts";
import { refuseWith, saveOnce } from "./refuse.ts";

/** Only an order that waits can be sent or collected, and only one of the two fits it. */
const stillWaits = Effect.fnUntraced(function* (id: string, collects: boolean) {
  const refuse = yield* refuseWith;
  return refuse(
    {
      en: "This order doesn't wait any more. Somebody has sent or cancelled it.",
      fr: "Cette commande n'attend plus. Quelqu'un l'a envoyée ou annulée.",
    },
    `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM shop_orders
      WHERE id = ? AND state = 'paid' AND collects = ?)`,
    [id, Number(collects)],
  );
});

export const markSent = Effect.fn("shop.markSent")(function* ({
  id,
  trackingUrl,
}: StaffInput<"shop.mark_sent">) {
  const { sql } = yield* Database;
  const tracking = trackingUrl?.trim() || null;
  if (tracking !== null && !/^https?:$/u.test(URL.parse(tracking)?.protocol ?? ""))
    return yield* staffRefusal("invalid", {
      en: "Paste the whole address, such as https://www.royalmail.com/track/AB123.",
      fr: "Collez l'adresse entière, comme https://www.laposte.fr/suivi/AB123.",
    });
  yield* saveOnce([
    yield* stillWaits(id, false),
    sql`UPDATE shop_orders SET state = 'sent', sent_at = ${yield* Clock.currentTimeMillis},
      tracking_url = ${tracking} WHERE id = ${id}`,
    countToSend(sql, id),
    yield* (yield* Jobs).save(sentJob, { order: id }),
  ]);
  return null;
});

export const markCollected = Effect.fn("shop.markCollected")(function* ({
  id,
}: StaffInput<"shop.mark_collected">) {
  const { sql } = yield* Database;
  yield* saveOnce([
    yield* stillWaits(id, true),
    sql`UPDATE shop_orders SET state = 'collected', sent_at = ${yield* Clock.currentTimeMillis}
      WHERE id = ${id}`,
    countToSend(sql, id),
  ]);
  return null;
});

/** The payment engine gives the money back, and tells the order that it is cancelled. */
export const cancelOrder = Effect.fn("shop.cancelOrder")(function* ({
  id,
}: StaffInput<"shop.cancel_order">) {
  const order = yield* placedOrder(id);
  if (order.state === "cancelled" || order.payment_id === null) return null;
  const { staff } = yield* Call;
  yield* startRefund({
    target: { payment: order.payment_id },
    amount: null,
    keep: false,
    once: null,
    cause: { _tag: "staff", name: staff?.name ?? "" },
  });
  return null;
});
