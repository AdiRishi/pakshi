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
  const find = Effect.fnUntraced(function* (receipt: string, amount: Amount) {
    const { items } = yield* api.get("orders", Orders, { receipt });
    const order = items.find((one) => one.receipt === receipt);
    if (!order) return null;
    if (order.amount !== theirs(amount) || order.currency !== amount.currency)
      return yield* new ProviderUnclear({
        message: "Razorpay has this order with another amount.",
        keyRefused: false,
      });
    return order;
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
            find(receipt, amount).pipe(
              Effect.filterOrFail(
                (order) => order !== null,
                () => refused(declined),
              ),
            ),
          ),
        ),
    paymentsOf: ({ id, status }: typeof Order.Type) =>
      // "created" lasts until somebody tries to pay.
      status === "created"
        ? Effect.succeed([])
        : api.get(`orders/${id}/payments`, Payments).pipe(Effect.map(({ items }) => items)),
  };
}
