import type { Confirmation } from "@pakshi/payments-runtime";
import type { Permission, StaffClient } from "@pakshi/staff";
import { openShop, type Shop } from "@repo/store-fixture";
import { makeTestPayments, type TestPaymentsOptions } from "@repo/test-payments";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { assert, expect } from "vitest";

import { studio } from "./studio.ts";

const siteOrigin = "https://walks.example.com";
export const buyer = "guest:walks";
export const giftCardCode = "walks-festival-2026";

export async function shop(
  permissions: Permission[],
  settings: TestPaymentsOptions["settings"] = {},
) {
  const merchant = makeTestPayments({
    db: env.DB,
    merchant: "Weekend Walks",
    origin: "https://pay.example.com",
    siteOrigin,
    settings,
  });
  await merchant.initialize();
  const checkout = await openShop({
    db: env.DB,
    returnOrigin: siteOrigin + "/thanks",
    provider: merchant.provider,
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
  });
  const api = await studio(
    {
      orders: checkout.orders,
      commerce: checkout.commerce,
      payments: checkout,
      orderUrl: siteOrigin + "/my-order",
    },
    permissions,
  );

  const notify = (event: Parameters<Shop["webhook"]>[0]) =>
    Effect.runPromise(checkout.webhook(event));
  async function pay(result: Confirmation) {
    assert(result.status === "ready" && result.action.kind === "hosted");
    const url = new URL(result.action.url);
    const response = await merchant.fetch(
      new Request(url, {
        method: "POST",
        headers: { Origin: url.origin },
        body: new URLSearchParams({ decision: "pay" }),
      }),
      notify,
    );
    expect(response.status).toBe(303);
    return result.checkoutId;
  }
  const settle = async () => {
    await merchant.drain(notify);
    await Effect.runPromise(checkout.drain());
  };
  return { checkout, api, pay, settle };
}

export async function mixedCart(checkout: Shop, api: StaffClient, credit: number) {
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
  const recipientId = await Effect.runPromise(checkout.customers.resolve("kim"));
  const plan = await Effect.runPromise(site.prepare({ ...cart, recipientId }));
  assert(plan.status === "ready");
  const quote = { source: "commerce", quoteId: plan.quote.id };
  return Effect.runPromise(checkout.confirm({ ...quote, buyer, recipientId }));
}
