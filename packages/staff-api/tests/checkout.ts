import payments from "@pakshi/payments-runtime";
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
        },
      },
    ),
  );
  const { release } = checkout;
  const visit = { waitUntil: () => {}, callSite: null };
  const operations: Parameters<typeof studio>[0] = {
    permissions: release.permissions,
    find: release.findStaffOperation,
    run: (effect, staff) => release.runStaff(effect, { ...visit, staff }),
  };
  const api = await studio(operations, permissions);

  /** Sells one map and returns its checkout. */
  async function sell() {
    const started = await Effect.runPromise(
      checkout.start({ buyer: "user:kim", offer: "map", idempotencyKey: "map" }),
    );
    assert(started.status === "ready");
    merchant.pay(started.checkoutId);
    assert(await Effect.runPromise(checkout.webhook(merchant.notice(started.checkoutId))));
    await Effect.runPromise(checkout.drain());
    return started.checkoutId;
  }
  return { operations, api, sell };
}
