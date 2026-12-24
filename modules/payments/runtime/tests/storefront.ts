import { makeAccess } from "@pakshi/access-runtime";
import { makeCustomers } from "@pakshi/customers-runtime";
import { makeOrders } from "@pakshi/orders-runtime";
import { makeSubscriptions } from "@pakshi/subscriptions-runtime";
import { env } from "cloudflare:workers";
import { Effect } from "effect";

import * as Checkout from "../src/index.ts";
import { RefundingMerchant } from "./merchant.ts";

const item = { currency: "GBP", taxClass: "standard" };
export const offers = {
  audio: {
    ...item,
    title: "Harbour Loop",
    amount: 800,
    fulfilment: { kind: "access", resource: "harbour-loop" },
  },
  beach: {
    ...item,
    title: "Beach walk",
    amount: 400,
    fulfilment: { kind: "access", resource: "beach" },
  },
  library: {
    ...item,
    title: "Library pass",
    amount: 1500,
    fulfilment: {
      kind: "pass",
      plan: "library",
      periodMonths: 1,
      resources: ["harbour-loop", "headland"],
    },
  },
  map: {
    ...item,
    title: "Printed map",
    amount: 500,
    fulfilment: { kind: "order", collection: "Clock tower" },
  },
} satisfies Checkout.CheckoutOptions["offers"];

export const buyer = "guest:order-21";
export const recording = { buyer, offer: "audio", idempotencyKey: "recording" };
export const membership = { buyer, offer: "library", idempotencyKey: "membership" };
export const map = { buyer, offer: "map", idempotencyKey: "map" };

export interface Storefront {
  readonly merchant: RefundingMerchant;
  readonly options: Checkout.CheckoutOptions;
  readonly checkout: Checkout.Checkout;
  readonly customers: ReturnType<typeof makeCustomers>;
  readonly access: ReturnType<typeof makeAccess>;
  readonly subscriptions: ReturnType<typeof makeSubscriptions>;
  readonly orders: ReturnType<typeof makeOrders>;
  readonly recipientId: string;
}

/** A site without Commerce, which sells only the offers above. */
export const storefront = Effect.fnUntraced(function* (
  changes: Partial<Checkout.CheckoutOptions> & { provider?: RefundingMerchant } = {},
): Effect.fn.Return<Storefront> {
  const { DB: db } = env;
  const merchant = changes.provider ?? new RefundingMerchant();
  const customers = makeCustomers(db);
  const access = makeAccess({ db, customers });
  const subscriptions = makeSubscriptions({ db, customers, access: access.memberships });
  const orders = makeOrders({ db });
  const options: Checkout.CheckoutOptions = {
    db,
    returnOrigin: "https://walks.example",
    offers,
    tax: { mode: "inclusive", rates: { standard: 2000 } },
    access,
    subscriptions,
    orders,
    ...changes,
    provider: merchant,
  };
  const checkout = Checkout.makeCheckout(options);
  for (const module of [customers, access, subscriptions, orders, checkout])
    yield* module.initialize();
  const recipientId = yield* customers.resolve("kim");
  return { merchant, options, checkout, customers, access, subscriptions, orders, recipientId };
});

export const ready = Effect.fnUntraced(function* (operation: Effect.Effect<Checkout.Confirmation>) {
  const result = yield* operation;
  if (result.status !== "ready") throw new Error(JSON.stringify(result));
  return result;
});
