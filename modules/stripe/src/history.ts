import type { History } from "@repo/payments/provider";
import { quoteTime } from "@repo/payments/provider-tools";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { StripeApi } from "./api.ts";
import { ours } from "./currencies.ts";
import { ListedPayment, ListedSession, TakenFrom } from "./objects.ts";

const arrives = new Set(["succeeded", "processing"]);

/** Everything with a name of Pakshi's that was made since a time. */
export const history = (api: StripeApi) =>
  Effect.fn("Stripe.history")(function* (since: Date) {
    const query = { created: { gte: Math.floor(since.getTime() / 1000) } };
    const [sessions, payments, refunds, disputes] = yield* Effect.all(
      [
        Stream.runCollect(api.list("checkout/sessions", ListedSession, query)),
        Stream.runCollect(api.list("payment_intents", ListedPayment, query)),
        Stream.runCollect(api.list("refunds", TakenFrom, query)),
        Stream.runCollect(api.list("disputes", TakenFrom, query)),
      ],
      { concurrency: "unbounded" },
    );
    const paid: History["paid"] = [
      ...sessions.flatMap((session) => {
        const { id, status, metadata, amount_total, currency, customer_details: buyer } = session;
        const { payment_intent: payment } = session;
        const name = metadata?.["pakshi_checkout"];
        if (name === undefined || status !== "complete") return [];
        const amount = ours(amount_total ?? 0, (currency ?? "").toUpperCase());
        return [
          {
            id: name,
            reference: id,
            amount,
            email: buyer?.email ?? null,
            payment,
            ...quoteTime(metadata?.["pakshi_quoted_at"]),
          },
        ];
      }),
      ...payments.flatMap(
        ({ id: payment, status, metadata, amount, amount_received, currency }) => {
          const name = metadata?.["pakshi_charge"];
          if (name === undefined || !arrives.has(status)) return [];
          const sum = ours(
            status === "succeeded" ? amount_received : amount,
            currency.toUpperCase(),
          );
          return [{ id: name, reference: null, amount: sum, email: null, payment }];
        },
      ),
    ];
    const takenBack = [...refunds, ...disputes].flatMap(({ payment_intent: id }) => id ?? []);
    return { paid, takenBack: [...new Set(takenBack)] };
  });
