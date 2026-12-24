import payments from "@pakshi/payments-runtime";
import type { CheckoutResult, Confirmation } from "@repo/payments-contract";
import { openSite, RefundingMerchant } from "@repo/store-fixture";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { assert } from "vitest";

import { studio } from "./studio.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      FILES: R2Bucket;
      LIMITER: RateLimit;
    }
  }
}

export const buyer = "user:kim";

/** A site that sells, with Studio open for a member who has these permissions. */
export async function shop(permissions: string[]) {
  const merchant = new RefundingMerchant();
  const checkout = await Effect.runPromise(
    openSite(
      { payments, db: env.DB, files: env.FILES, limiter: env.LIMITER },
      {
        merchants: [merchant],
        features: ["customers", "access", "subscriptions", "orders", "commerce"],
        tax: { mode: "inclusive", rates: { standard: 2000 } },
        offers: {
          map: {
            title: "Printed map",
            amount: 500,
            currency: "GBP",
            taxClass: "standard",
            fulfilment: { kind: "order", collection: "Clock tower" },
          },
          audio: {
            title: "Harbour Loop",
            amount: 800,
            currency: "GBP",
            taxClass: "standard",
            fulfilment: { kind: "access", resource: "loop" },
          },
        },
      },
    ),
  );
  const { release } = checkout;
  const visit = { waitUntil: () => {}, callSite: null };
  const services = {
    operations: {
      permissions: [...release.permissions, { id: "notes.read", label: "Read notes" }],
      find: release.findStaffOperation,
      run: (effect, staff) => release.runStaff(effect, { ...visit, staff }),
    },
  } satisfies Parameters<typeof studio>[0];
  const api = await studio(services, permissions);

  async function pay(result: CheckoutResult | Confirmation) {
    assert(result.status === "ready");
    merchant.pay(result.checkoutId);
    assert(await Effect.runPromise(checkout.webhook(merchant.notice(result.checkoutId))));
    return result.checkoutId;
  }
  const settle = () => Effect.runPromise(checkout.drain());
  const start = (offer: "map" | "audio", idempotencyKey: string) =>
    Effect.runPromise(
      checkout.start({
        buyer,
        offer,
        idempotencyKey,
        ...(offer === "audio" && { recipient: "kim" }),
      }),
    );
  return { checkout, merchant, services, api, start, pay, settle };
}
