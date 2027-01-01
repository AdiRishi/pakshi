import type { History } from "@repo/payments/provider";
import { quoteTime } from "@repo/payments/provider-tools";
import * as Effect from "effect/Effect";

import { allPages, type RazorpayApi } from "./api.ts";
import { ours } from "./currencies.ts";
import { Disputes, Orders, ourNotes, Payers, TakenFrom } from "./objects.ts";

/** Everything with a name of Pakshi's that was made since a time. A paid order stays paid. */
export const history = (api: RazorpayApi) =>
  Effect.fn("Razorpay.history")(function* (since: Date) {
    const from = Math.floor(since.getTime() / 1000);
    const [orders, payments, refunds, disputes] = yield* Effect.all(
      [
        allPages((page) => api.get("orders", Orders, { from, ...page })),
        allPages((page) => api.get("payments", Payers, { from, ...page })),
        allPages((page) => api.get("refunds", TakenFrom, { from, ...page })),
        allPages((page) => api.get("disputes", Disputes, { from, ...page })),
      ],
      { concurrency: "unbounded" },
    );
    // An order can have several tries, and one that brought the money.
    const payers = new Map(
      payments.filter(({ captured }) => captured).map((one) => [one.order_id, one]),
    );
    const paid = orders.flatMap(
      ({ id: order, status, notes = {}, amount, currency }): History["paid"] => {
        const {
          pakshi_checkout: checkout,
          pakshi_charge: charge,
          pakshi_quoted_at: time,
        } = ourNotes(notes);
        const id = checkout ?? charge;
        if (status !== "paid" || id === undefined) return [];
        const payer = payers.get(order);
        return [
          {
            id,
            reference: null,
            amount: payer ? ours(payer.amount, payer.currency) : ours(amount, currency),
            email: payer?.email ?? null,
            payment: payer?.id ?? null,
            ...quoteTime(time),
          },
        ];
      },
    );
    const takenBack = [...refunds, ...disputes].map(({ payment_id: id }) => id);
    return { paid, takenBack: [...new Set(takenBack)] };
  });
