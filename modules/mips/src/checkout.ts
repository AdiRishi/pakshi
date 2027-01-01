import { momentOf } from "@repo/definition/time";
import {
  type Checkout,
  type Opened,
  type PaymentProvider,
  ProviderRefused,
  ProviderUnclear,
  type Standing,
} from "@repo/payments/provider";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { MipsApi } from "./api.ts";
import { amountIn, type Order, orderFor, orders } from "./order.ts";
import { frameIn, pageOfMips } from "./payment-zone.ts";
import { referenceOf } from "./reference.ts";

/** 1 rupee, euro, pound, dollar or rand. */
export const least = 100;

const PaymentZone = Schema.Struct({
  answer: Schema.Struct({
    operation_status: Schema.Literal("success"),
    payment_zone_data: Schema.String,
  }),
});

/** Such as "2026-12-25 14:03:59", in Mauritius. The present if mIPS doesn't say. */
const paidAt = Effect.fnUntraced(function* ({ last_transaction_date: date }: typeof Order.Type) {
  const now = yield* Clock.currentTimeMillis;
  const time = date ? momentOf(date.replace(" ", "T"), "Indian/Mauritius") : undefined;
  return new Date(time === undefined ? now : Math.min(time, now));
});

const framed = (url: string): Opened => ({ entrance: { kind: "frame", url }, reference: null });

const standingOf = Effect.fnUntraced(function* (
  order: typeof Order.Type,
): Effect.fn.Return<Standing> {
  switch (order.order_status) {
    case "success":
      return {
        state: "paid",
        amount: amountIn(order),
        at: yield* paidAt(order),
        reference: order.id_order,
        // The buyer pays each renewal themselves.
        method: null,
      };
    case "expired":
    case "cancelled":
      return { state: "failed", reason: { because: "nobody_paid", said: order.order_status } };
    // After a declined card the buyer can try again.
    case "waiting":
    case "fail":
      return { state: "open" };
    default:
      return { state: "processing" };
  }
});

export function checkouts(api: MipsApi, takes: NonNullable<PaymentProvider["takes"]>) {
  const { find, cancel } = orders(api);

  const look = Effect.fn("Mips.look")(function* ({ id, amount }: Checkout) {
    const reference = referenceOf(id);
    const order = reference && (yield* find(reference, amount));
    return order ? yield* standingOf(order) : null;
  });

  /** For an order that exists, mIPS makes no second page, and its link leads to the first. */
  const openAgain = Effect.fnUntraced(function* (
    reference: string,
    { amount }: Checkout,
    refusal: string,
  ): Effect.fn.Return<Opened, ProviderRefused | ProviderUnclear> {
    const order = yield* find(reference, amount);
    if (!order) return yield* new ProviderRefused({ message: refusal });
    const { minorUnits, currency } = amountIn(order);
    if (minorUnits !== amount.minorUnits || currency !== amount.currency)
      return yield* new ProviderUnclear({
        message: "mIPS has this order with another amount.",
        keyRefused: false,
      });
    const standing = yield* standingOf(order);
    if (standing.state === "failed")
      return yield* new ProviderRefused({ message: "Nobody can pay this order any more." });
    const url = order.order_link ? pageOfMips(order.order_link) : null;
    if (standing.state === "open" && url !== null) return framed(url);
    return yield* new ProviderUnclear({
      message:
        standing.state === "open"
          ? "mIPS does not show the page of this payment a second time."
          : "The buyer has already paid this order.",
      keyRefused: false,
    });
  });

  return {
    open: Effect.fn("Mips.open")(function* (
      checkout: Checkout,
    ): Effect.fn.Return<Opened, ProviderRefused | ProviderUnclear> {
      const { id, amount, returnUrl, language } = checkout;
      const reference = referenceOf(id);
      if (reference === null)
        return yield* new ProviderRefused({ message: "mIPS needs a UUID for a payment." });
      if (!takes(amount.currency))
        return yield* new ProviderRefused({
          message: `The settings for mIPS don't include ${amount.currency}.`,
        });
      if (amount.minorUnits < least)
        return yield* new ProviderRefused({ message: "mIPS takes at least 1.00." });
      const answer = yield* api(
        "load_payment_zone",
        {
          order: orderFor(reference, amount),
          iframe_behavior: {
            custom_redirection_url: returnUrl,
            // It has only these two, and somebody who reads Kreol reads French.
            language: /^(?:fr|mfe)\b/u.test(language) ? "FR" : "EN",
          },
          request_mode: "simple",
          touchpoint: "web",
        },
        PaymentZone,
      ).pipe(
        Effect.catchTag("MipsDeclined", ({ message }) => Effect.succeed({ refusal: message })),
      );
      if ("refusal" in answer) return yield* openAgain(reference, checkout, answer.refusal);
      const url = yield* frameIn(answer.answer.payment_zone_data);
      if (url === null)
        return yield* new ProviderUnclear({
          message: "mIPS answered with a page that Pakshi doesn't trust.",
          keyRefused: false,
        });
      return framed(url);
    }),
    look,
    close: Effect.fn("Mips.close")(function* (
      checkout: Checkout,
    ): Effect.fn.Return<Standing, ProviderUnclear> {
      const reference = referenceOf(checkout.id);
      if (reference !== null) yield* cancel(reference, checkout.amount);
      const standing = yield* look(checkout);
      if (!standing) return { state: "failed", reason: { because: "nobody_paid", said: null } };
      if (standing.state !== "open") return standing;
      return yield* new ProviderUnclear({
        message: "mIPS still has this order open after cancellation.",
        keyRefused: false,
      });
    }),
  };
}
