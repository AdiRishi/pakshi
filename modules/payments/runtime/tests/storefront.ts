import { env } from "cloudflare:workers";
import { Effect } from "effect";

import * as Checkout from "../src/checkout.ts";
import { RefundingMerchant } from "./merchant.ts";

export const offers = {
  audio: {
    title: "Harbour Loop",
    amount: 800,
    currency: "GBP",
    fulfilment: { kind: "access", resource: "harbour-loop" },
  },
  library: {
    title: "Library pass",
    amount: 1500,
    currency: "GBP",
    fulfilment: {
      kind: "pass",
      plan: "library",
      periodMonths: 1,
      resources: ["harbour-loop", "headland"],
    },
  },
  map: {
    title: "Printed map",
    amount: 500,
    currency: "GBP",
    fulfilment: { kind: "order", collection: "Clock tower" },
  },
} satisfies Record<string, Checkout.CheckoutOffer>;

export const buyer = "guest:order-21";
export const storefront = Effect.fnUntraced(function* (
  changes: Partial<Omit<Checkout.CheckoutOptions, "provider">> = {},
) {
  const merchant = new RefundingMerchant();
  const options: Checkout.CheckoutOptions = {
    db: env.DB,
    attempts: env.ATTEMPTS,
    provider: merchant,
    offers,
    returnOrigin: "https://walks.example",
    ...changes,
  };
  const checkout = Checkout.makeCheckout(options);
  yield* checkout.initialize();
  return { merchant, options, checkout };
});

export const ready = Effect.fnUntraced(function* (operation: Effect.Effect<Checkout.Confirmation>) {
  const result = yield* operation;
  if (result.status !== "ready") throw new Error(JSON.stringify(result));
  return result;
});
