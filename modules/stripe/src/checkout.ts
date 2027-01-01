import {
  type Checkout,
  ProviderRefused,
  ProviderUnclear,
  type SavedMethod,
  type Standing,
} from "@repo/payments/provider";
import { quoteMetadata } from "@repo/payments/provider-tools";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { refused, type StripeApi } from "./api.ts";
import { ours, theirs } from "./currencies.ts";
import { languageOf } from "./languages.ts";
import { savedMethod } from "./method.ts";
import { CheckoutSession, SessionIdentity } from "./objects.ts";

const mostLines = 100;
const lookbackSeconds = Duration.toSeconds({ days: 1, minutes: 1 });

/** Stripe has no line below zero, such as a discount, and no more than 100 lines. */
function linesOf({ lines, amount }: Checkout) {
  if (lines.length <= mostLines && lines.every((line) => line.amount.minorUnits >= 0)) return lines;
  const rest = lines.length - 3;
  const names = lines.slice(0, 3).map(({ title }) => title);
  return [{ title: names.join(", ") + (rest > 0 ? ` + ${rest}` : ""), amount }];
}

/** https://docs.stripe.com/api/checkout/sessions/create */
function questionFor(checkout: Checkout) {
  const { id, amount, buyer, agreement, returnUrl } = checkout;
  const currency = amount.currency.toLowerCase();
  const metadata = { pakshi_checkout: id };
  const saving = agreement && {
    // Pakshi charges it later without the buyer. Only cards can do that for every account.
    "allowed_payment_method_types[]": "card",
    customer_creation: "always",
    custom_text: { submit: { message: agreement.description } },
  };
  const shared = {
    client_reference_id: id,
    metadata: { ...metadata, ...quoteMetadata(checkout) },
    customer_email: buyer.email ?? undefined,
    success_url: returnUrl,
    cancel_url: returnUrl,
    expires_at: Math.floor(checkout.expiresAt.getTime() / 1000),
    locale: languageOf(checkout.language),
    // Otherwise Stripe asks people to open an account with its own Link.
    wallet_options: { link: { display: "never" } },
    ...saving,
  };
  if (amount.minorUnits === 0)
    return { ...shared, mode: "setup", currency, setup_intent_data: { metadata } };
  const lines = linesOf(checkout);
  const items = lines.map(({ title, amount: price }) => ({
    quantity: 1,
    price_data: { currency, unit_amount: theirs(price), product_data: { name: title } },
  }));
  return {
    ...shared,
    mode: "payment",
    // Otherwise Stripe can show and take another currency than the site does.
    adaptive_pricing: { enabled: false },
    line_items: Object.fromEntries(items.entries()),
    payment_intent_data: {
      metadata,
      description: lines
        .map(({ title }) => title)
        .join(", ")
        .slice(0, 1000),
      setup_future_usage: agreement ? "off_session" : undefined,
    },
  };
}

type Session = typeof CheckoutSession.Type;

/** `null` if there was no agreement, or Stripe didn't keep the card for later. */
const methodFrom = (
  { agreement }: Checkout,
  method: NonNullable<Session["payment_intent"]>["payment_method"],
): SavedMethod | null => (agreement && method ? savedMethod(method) : null);

function standingOf(checkout: Checkout, session: Session): Standing {
  const { status, payment_intent: payment, setup_intent: setup } = session;
  // The payment knows first, because the session follows it a moment later.
  if (payment?.status === "succeeded" && payment.latest_charge)
    return {
      state: "paid",
      amount: ours(payment.amount_received, payment.currency.toUpperCase()),
      at: new Date(payment.latest_charge.created * 1000),
      reference: payment.id,
      method: methodFrom(checkout, payment.payment_method),
    };
  if (setup?.status === "succeeded" && setup.latest_attempt)
    return {
      state: "paid",
      amount: ours(session.amount_total ?? 0, (session.currency ?? "").toUpperCase()),
      at: new Date(setup.latest_attempt.created * 1000),
      reference: setup.id,
      method: methodFrom(checkout, setup.payment_method),
    };
  if (payment?.status === "processing" || setup?.status === "processing")
    return { state: "processing" };
  if (status === "open") return { state: "open" };
  if (status === "expired")
    return { state: "failed", reason: { because: "nobody_paid", said: null } };
  // Only Stripe's page can try again, and the buyer has left it.
  if (payment?.status === "requires_payment_method" || payment?.status === "canceled")
    return {
      state: "failed",
      reason: { because: "declined", said: payment.last_payment_error?.code ?? payment.status },
    };
  return { state: "processing" };
}

export function checkouts(api: StripeApi) {
  const read = (id: string, checkout: Checkout) =>
    api
      .get(`checkout/sessions/${id}`, CheckoutSession, {
        "expand[]": [
          "payment_intent.latest_charge",
          "payment_intent.payment_method",
          "setup_intent.payment_method",
          "setup_intent.latest_attempt",
        ],
      })
      .pipe(
        Effect.filterOrFail(
          (session) => session.id === id && session.metadata?.["pakshi_checkout"] === checkout.id,
          () =>
            new ProviderUnclear({
              message: "Stripe returned a different checkout.",
              keyRefused: false,
            }),
        ),
      );

  /**
   * Stripe can't look for our name, so this reads what was opened in the day before `expiresAt`. A
   * session lives no longer than that.
   */
  const find = Effect.fnUntraced(function* (checkout: Checkout) {
    const expires = Math.floor(checkout.expiresAt.getTime() / 1000);
    const found = yield* api
      .list("checkout/sessions", SessionIdentity, {
        created: { gte: expires - lookbackSeconds, lte: expires },
      })
      .pipe(
        Stream.filter(({ metadata }) => metadata?.["pakshi_checkout"] === checkout.id),
        Stream.runHead,
      );
    return Option.isNone(found) ? null : yield* read(found.value.id, checkout);
  });

  const known = (checkout: Checkout) =>
    checkout.reference === null ? find(checkout) : read(checkout.reference, checkout);

  return {
    /**
     * Stripe answers the same question the same way for a day, and by then `expiresAt` is over, which
     * Stripe refuses. So this can't make a second session.
     */
    open: Effect.fn("Stripe.open")(function* (checkout: Checkout) {
      if (checkout.amount.minorUnits === 0 && !checkout.agreement)
        return yield* new ProviderRefused({ message: "There is nothing to pay." });
      const { id } = yield* api
        .post(
          "checkout/sessions",
          Schema.Struct({ id: Schema.String }),
          questionFor(checkout),
          `pakshi-checkout-${checkout.id}`,
        )
        .pipe(Effect.catchTag("StripeDeclined", (declined) => Effect.fail(refused(declined))));
      // The answer can be an old one, so ask how it is now.
      const session = yield* read(id, checkout);
      const standing = standingOf(checkout, session);
      if (standing.state === "open" && session.url)
        return { entrance: { kind: "redirect", url: session.url }, reference: id } as const;
      if (standing.state === "failed")
        return yield* new ProviderRefused({ message: "Nobody can pay on this page any more." });
      return yield* new ProviderUnclear({
        message: "The buyer has already paid on Stripe's page.",
        keyRefused: false,
      });
    }),
    look: Effect.fn("Stripe.look")(function* (checkout: Checkout) {
      const session = yield* known(checkout);
      return session && standingOf(checkout, session);
    }),
    close: Effect.fn("Stripe.close")(function* (checkout: Checkout) {
      const session = yield* known(checkout);
      if (!session)
        return { state: "failed", reason: { because: "nobody_paid", said: null } } as const;
      if (session.status === "open")
        yield* (
          api
            .post(`checkout/sessions/${session.id}/expire`, Schema.Struct({ id: Schema.String }))
            // The buyer was faster, and the next look says so.
            .pipe(Effect.catchTag("StripeDeclined", () => Effect.void))
        );
      return standingOf(checkout, yield* read(session.id, checkout));
    }),
  };
}
