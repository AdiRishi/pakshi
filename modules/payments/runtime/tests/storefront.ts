import type { Confirmation, PaymentsOptions } from "@repo/payments-contract";
import {
  openSite,
  records,
  RefundingMerchant,
  shared,
  type Settings,
  type Site,
} from "@repo/store-fixture";
import { env } from "cloudflare:workers";
import { Effect } from "effect";

import payments from "../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      LIMITER: RateLimit;
    }
  }
}

export type { Settings } from "@repo/store-fixture";
export type Checkout = Site;

const bindings = { payments, db: env.DB, files: env.FILES, limiter: env.LIMITER };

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
} satisfies PaymentsOptions["offers"];

/** Kim is signed in, and buys everything unless a test says otherwise. */
export const buyer = "user:kim";
export const recording = { buyer, offer: "audio", idempotencyKey: "recording", recipient: "kim" };
export const membership = {
  buyer,
  offer: "library",
  idempotencyKey: "membership",
  subscriber: "kim",
};
export const map = { buyer, offer: "map", idempotencyKey: "map" };
export const contact = { name: "Asha Rao", email: "asha@walks.example" };

/** A site without Commerce, which sells only the offers above. */
export const storefront = Effect.fnUntraced(function* ({
  merchant = new RefundingMerchant(),
  ...settings
}: Settings & { readonly merchant?: RefundingMerchant } = {}) {
  const kept = shared();
  const first = { merchants: [merchant], offers, ...settings };
  const checkout = yield* openSite(bindings, first, kept);
  /** Deploys another release of the site, on the same database and queue. */
  const deploy = (changes: Settings) => openSite(bindings, { ...first, ...changes }, kept);
  return { checkout, merchant, deploy };
});

export const { access, customers, subscriptions } = records(bindings);

export const ready = Effect.fnUntraced(function* (operation: Effect.Effect<Confirmation, Error>) {
  const result = yield* operation;
  if (result.status !== "ready") throw new Error(JSON.stringify(result));
  return result;
});
