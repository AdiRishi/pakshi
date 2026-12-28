import { orderPaymentLinks } from "@repo/payments";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { OrderRow } from "./rows.ts";

/** The provider can extend a hold, or leave payment unresolved beyond its deadline. */
export const draftStatuses = Effect.fnUntraced(function* (orders: readonly OrderRow[]) {
  const ids = orders.flatMap(({ payment_id }) => payment_id ?? []);
  const payments = ids.length ? yield* orderPaymentLinks(ids) : null;
  const now = yield* Clock.currentTimeMillis;
  return ({ id, held_until: heldUntil, payment_id: paymentId }: OrderRow) => {
    const expired = { state: "expired", url: null, heldUntil } as const;
    if (paymentId === null)
      return heldUntil !== null && heldUntil > now
        ? ({ state: "held", url: null, heldUntil } as const)
        : expired;
    const payment = payments?.get(paymentId);
    if (payment?.order !== id) return expired;
    if (payment.state === "processing" || (payment.state === "open" && payment.url === null))
      return { state: "checking", url: null, heldUntil } as const;
    if (!payment.url || payment.until === null || heldUntil === null) return expired;
    const until = Math.min(heldUntil, payment.until);
    if (until <= now) return expired;
    return {
      state: "submitted",
      url: payment.url,
      amount: payment.amount,
      heldUntil: until,
    } as const;
  };
});

export const draftStatus = Effect.fnUntraced(function* (order: OrderRow) {
  if (order.status !== "draft")
    return { state: order.status, url: null, heldUntil: order.held_until } as const;
  const status = (yield* draftStatuses([order]))(order);
  if (status.state === "checking") return { ...status, state: "submitted" as const };
  return status.state === "submitted" ? { ...status, url: yield* status.url } : status;
});
