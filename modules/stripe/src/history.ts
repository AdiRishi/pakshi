import type { History } from "@repo/payments/provider";
import { quoteTime } from "@repo/payments/provider-tools";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { StripeApi } from "./api.ts";
import { ours } from "./currencies.ts";
import { ListedPayment, ListedSession, TakenFrom } from "./objects.ts";

function outcomeOf(
  { status, amount_received, currency }: typeof ListedPayment.Type,
  created: number,
) {
  if (status === "succeeded") return { amount: ours(amount_received, currency.toUpperCase()) };
  if (status === "processing") return { pendingSince: created * 1000 };
  return null;
}

/** Everything with a name of Pakshi's that was made since a time. */
export const history = (api: StripeApi) =>
  Effect.fn("Stripe.history")(function* (since: Date) {
    const query = { created: { gte: Math.floor(since.getTime() / 1000) } };
    const [sessions, payments, refunds, disputes] = yield* Effect.all(
      [
        Stream.runCollect(
          api.list("checkout/sessions", ListedSession, {
            ...query,
            "expand[]": "data.payment_intent",
          }),
        ),
        Stream.runCollect(api.list("payment_intents", ListedPayment, query)),
        Stream.runCollect(api.list("refunds", TakenFrom, query)),
        Stream.runCollect(api.list("disputes", TakenFrom, query)),
      ],
      { concurrency: "unbounded" },
    );
    const paid: History["paid"] = [
      ...sessions.flatMap((session) => {
        const { id, status, metadata, currency, customer_details: buyer } = session;
        const { payment_intent: payment } = session;
        const name = metadata?.["pakshi_checkout"];
        if (name === undefined || status !== "complete") return [];
        // A completed session can still have a failed debit. Card setup has no PaymentIntent.
        const outcome = payment
          ? outcomeOf(payment, session.created)
          : currency && { amount: ours(0, currency.toUpperCase()) };
        if (!outcome) return [];
        return [
          {
            id: name,
            reference: id,
            ...outcome,
            email: buyer?.email ?? null,
            payment: payment?.id ?? null,
            ...quoteTime(metadata?.["pakshi_quoted_at"]),
          },
        ];
      }),
      ...payments.flatMap((payment) => {
        const id = payment.metadata?.["pakshi_charge"];
        if (id === undefined) return [];
        const outcome = outcomeOf(payment, payment.created);
        return outcome
          ? [{ id, reference: null, ...outcome, email: null, payment: payment.id }]
          : [];
      }),
    ];
    const takenBack = [...refunds, ...disputes].flatMap(({ payment_intent: id }) => id ?? []);
    return { paid, takenBack: [...new Set(takenBack)] };
  });
