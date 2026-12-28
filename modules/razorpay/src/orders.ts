import { type Amount, ProviderUnclear } from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import { type RazorpayApi, refused } from "./api.ts";
import { theirs } from "./currencies.ts";
import { Order, Orders, Payments } from "./objects.ts";

/**
 * Everything at Razorpay is paid through an order. The receipt is our name for it, and an order can
 * be paid only once: https://razorpay.com/docs/api/orders/create
 */
export function orders(api: RazorpayApi) {
  const find = Effect.fnUntraced(function* (receipt: string) {
    const { items } = yield* api.get("orders", Orders, { receipt });
    return items.find((one) => one.receipt === receipt) ?? null;
  });

  return {
    find,
    /** Gives the order of this name if there is one. */
    make: (receipt: string, amount: Amount, more: Readonly<Record<string, Schema.Json>>) =>
      api
        .post("orders", Order, {
          ...more,
          amount: theirs(amount),
          currency: amount.currency,
          receipt,
          // Razorpay then answers a repeated question with the first order:
          // https://razorpay.com/docs/api/error-handling#recover-a-request-that-timed-out
          unique_receipt: true,
        })
        .pipe(
          // The page about orders says that it refuses a repeated receipt instead.
          Effect.catchTag("RazorpayDeclined", (declined) =>
            find(receipt).pipe(
              Effect.filterOrFail(
                (order) => order !== null,
                () => refused(declined),
              ),
            ),
          ),
          // An order from before a restored backup can have another price, and nobody may pay that.
          Effect.filterOrFail(
            (order) =>
              order.receipt === receipt &&
              order.amount === theirs(amount) &&
              order.currency === amount.currency,
            () =>
              new ProviderUnclear({
                message: "Razorpay returned a different order or price.",
                keyRefused: false,
              }),
          ),
        ),
    paymentsOf: Effect.fnUntraced(function* ({ id, status }: typeof Order.Type) {
      const { items } = yield* api.get(`orders/${id}/payments`, Payments);
      const captures = items.filter((payment) => payment.captured).length;
      if (
        items.some((payment) => payment.order_id !== id) ||
        captures > 1 ||
        (status === "paid" && captures === 0)
      )
        return yield* new ProviderUnclear({
          message: "Razorpay did not identify the payment for this order.",
          keyRefused: false,
        });
      return items;
    }),
  };
}
