import payments from "@pakshi/payments-runtime";
import type { StaffClient } from "@pakshi/staff";
import type { CheckoutResult, Confirmation } from "@repo/payments-contract";
import { openSite, RefundingMerchant, type Site } from "@repo/store-fixture";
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
export const giftCardCode = "walks-festival-2026";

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
  const { release, commerce, orders, sales } = checkout;
  const visit = { waitUntil: () => {}, callSite: null };
  const services = {
    commerce,
    orders,
    sales,
    orderUrl: "https://walks.example/my-order",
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

export async function mixedCart(checkout: Site, api: StaffClient, credit: number) {
  const { commerce } = api;
  const create = (idempotencyKey: string) => ({ idempotencyKey, revision: null });
  const market = { market: "uk", currency: "GBP" };
  const variants = [
    { id: "map", title: "Printed map", amount: 500, fulfilment: { kind: "physical" } },
    {
      id: "audio",
      title: "Harbour Loop",
      amount: 800,
      fulfilment: { kind: "access", resource: "loop" },
    },
  ] as const;
  for (const { id, title, amount, fulfilment } of variants) {
    const product = { id, title, active: true };
    await commerce.saveProduct({ ...create("product-" + id), ...product, description: title });
    await commerce.saveVariant({
      ...create("variant-" + id),
      ...product,
      productId: id,
      fulfilment,
      taxClass: "standard",
    });
    await commerce.savePrice({
      ...create("price-" + id),
      ...market,
      variantId: id,
      amount,
      active: true,
    });
  }
  await commerce.saveTax({
    ...create("tax"),
    ...market,
    country: "GB",
    mode: "inclusive",
    rates: { standard: 0 },
    taxShipping: false,
  });
  await commerce.saveShipping({
    ...create("collect"),
    ...market,
    id: "club",
    label: "Clock tower",
    kind: "collection",
    active: true,
    amount: 0,
  });
  await commerce.adjustStock({
    ...create("stock"),
    variantId: "map",
    delta: 5,
    reason: "Delivery",
  });
  await commerce.issueGiftCard({
    id: "card",
    code: giftCardCode,
    currency: "GBP",
    amount: credit,
    idempotencyKey: "gift",
  });
  const cart = { buyer, cartId: "walks" };
  const { site } = checkout.commerce;
  await Effect.runPromise(
    site.saveCart({
      ...create("cart"),
      ...cart,
      ...market,
      giftCardCode,
      lines: [
        { variantId: "map", quantity: 1 },
        { variantId: "audio", quantity: 1 },
      ],
      delivery: { methodId: "club" },
    }),
  );
  const customerId = await Effect.runPromise(checkout.customers.resolve("kim"));
  const plan = await Effect.runPromise(
    site.prepare({ ...cart, recipientId: customerId, customerId }),
  );
  assert(plan.status === "ready");
  return Effect.runPromise(checkout.confirm({ buyer, source: "commerce", quoteId: plan.quote.id }));
}
