import { ask } from "@repo/module/runtime";
import { orderMoney } from "@repo/payments/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { OrderRow } from "./rows.ts";

/** The provider can extend a hold, or leave payment unresolved beyond its deadline. */
export const draftStatus = Effect.fnUntraced(function* (order: OrderRow) {
  const { status, held_until: heldUntil, payment_id: id } = order;
  if (status !== "draft") return { state: status, url: null, heldUntil } as const;
  const now = yield* Clock.currentTimeMillis;
  const expired = { state: "expired", url: null, heldUntil } as const;
  if (id === null)
    return heldUntil !== null && heldUntil > now
      ? ({ state: "held", url: null, heldUntil } as const)
      : expired;
  const payments = yield* ask(orderMoney, "of", { order: order.id });
  const payment = payments.find((one) => one.id === id);
  if (payment?.state === "processing" || (payment?.state === "open" && payment.url === null))
    return { state: "submitted", url: null, heldUntil } as const;
  if (!payment?.url || payment.until === null || heldUntil === null) return expired;
  const until = Math.min(heldUntil, payment.until);
  if (until <= now) return expired;
  return {
    state: "submitted",
    url: payment.url,
    amount: payment.amount,
    heldUntil: until,
  } as const;
});
