import type { Charge, ChargeStanding, SavedMethod } from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { unanswered, refused, type StripeApi } from "./api.ts";
import { ours, theirs } from "./currencies.ts";
import { partsOf } from "./method.ts";
import { PaymentIntent, PaymentMethod } from "./objects.ts";

/** https://docs.stripe.com/declines/codes */
const wantsBuyer = new Set(["authentication_required", "authentication_not_handled"]);
const ended = new Set(["revocation_of_authorization", "revocation_of_all_authorizations"]);

function standingOf(charge: Charge, payment: typeof PaymentIntent.Type): ChargeStanding {
  const { status, latest_charge, last_payment_error: failure } = payment;
  if (status === "succeeded" && latest_charge)
    return {
      state: "paid",
      amount: ours(payment.amount_received, payment.currency.toUpperCase()),
      at: new Date(latest_charge.created * 1000),
      reference: payment.id,
      method: charge.method,
    };
  if (status === "requires_action" || status === "requires_confirmation")
    return { state: "needs_buyer" };
  if (status !== "requires_payment_method" && status !== "canceled") return { state: "processing" };
  const code = failure?.decline_code ?? failure?.code ?? status;
  if (wantsBuyer.has(code)) return { state: "needs_buyer" };
  if (ended.has(code))
    return { state: "revoked", reason: { because: "agreement_over", said: code } };
  return { state: "failed", reason: { because: "declined", said: code } };
}

export function charges(api: StripeApi) {
  const look = Effect.fn("Stripe.lookCharge")(function* (charge: Charge) {
    const found = yield* api
      .list("payment_intents", PaymentIntent, {
        customer: partsOf(charge.method).customer,
        "expand[]": "data.latest_charge",
      })
      .pipe(
        Stream.filter(({ metadata }) => metadata?.["pakshi_charge"] === charge.id),
        Stream.runHead,
      );
    return Option.isNone(found) ? null : standingOf(charge, found.value);
  });

  /** Whether Stripe forgot the card, for example because staff removed it in the dashboard. */
  const isGone = (method: string) =>
    api.get(`payment_methods/${method}`, PaymentMethod).pipe(
      Effect.map(({ customer }) => customer === null),
      Effect.catchTag("ProviderUnclear", () => Effect.succeed(false)),
    );

  return {
    charge: Effect.fn("Stripe.charge")(function* (charge: Charge) {
      // Stripe may forget the name of a question after a day, and would then charge again.
      const earlier = yield* look(charge);
      if (earlier) return earlier;
      const { customer, method } = partsOf(charge.method);
      const { email } = charge.buyer;
      // They can have another address by now, and Stripe sends its receipts to this one.
      if (email !== null)
        yield* api
          .post(`customers/${customer}`, Schema.Struct({}), { email })
          .pipe(Effect.ignore({ log: "Warn", message: "Stripe didn't take a new address" }));
      return yield* api
        .post(
          "payment_intents",
          PaymentIntent,
          {
            amount: theirs(charge.amount),
            currency: charge.amount.currency.toLowerCase(),
            customer,
            payment_method: method,
            off_session: true,
            confirm: true,
            description: charge.description,
            metadata: { pakshi_charge: charge.id },
            "expand[]": "latest_charge",
          },
          `pakshi-charge-${charge.id}`,
        )
        .pipe(
          Effect.map((payment) => standingOf(charge, payment)),
          Effect.catchTag(
            "StripeDeclined",
            Effect.fnUntraced(function* (declined) {
              if (declined.payment !== null)
                return standingOf(
                  charge,
                  yield* api.get(`payment_intents/${declined.payment}`, PaymentIntent, {
                    "expand[]": "latest_charge",
                  }),
                );
              if (yield* isGone(method))
                return {
                  state: "revoked",
                  reason: { because: "agreement_over", said: "The card is gone." },
                } as const;
              return yield* refused(declined);
            }),
          ),
        );
    }),
    lookCharge: look,
    forget: Effect.fn("Stripe.forget")((method: SavedMethod) =>
      api
        .post(
          `payment_methods/${partsOf(method).method}/detach`,
          Schema.Struct({ id: Schema.String }),
        )
        .pipe(
          Effect.catchTag("StripeDeclined", (error) =>
            error.missing
              ? Effect.void
              : isGone(partsOf(method).method).pipe(
                  Effect.filterOrFail(
                    (gone) => gone,
                    () => unanswered(error),
                  ),
                ),
          ),
          Effect.asVoid,
        ),
    ),
  };
}
