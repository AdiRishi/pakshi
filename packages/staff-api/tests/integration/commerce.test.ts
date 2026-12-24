import { makeCommerce } from "@pakshi/commerce-runtime";
import { openDatabase } from "@repo/runtime-context";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { studio } from "../studio.ts";

const product = {
  id: "map",
  title: "Harbour map",
  description: "A trail map",
  active: true,
  revision: null,
  idempotencyKey: "map",
};
const market = { market: "uk", currency: "GBP", revision: null };

async function shop() {
  const commerce = makeCommerce({ db: env.DB, database: openDatabase(env.DB) });
  await Effect.runPromise(commerce.initialize());
  return (await studio({ commerce }, ["commerce.manage"])).commerce;
}

it("saves a regional offer and stock, preserving the original revision on a retry", async () => {
  const api = await shop();
  const saved = await api.saveProduct(product);
  assert(saved.status === "saved");
  const revision = saved.revision;
  const correction = { ...product, title: "Harbour trail", revision, idempotencyKey: "rename" };
  expect(await api.saveProduct(correction)).toMatchObject({ status: "saved" });
  expect(await api.saveProduct(product)).toEqual(saved);
  expect(await api.saveProduct({ ...correction, idempotencyKey: "stale" })).toEqual({
    status: "conflict",
  });
  const variantId = "folded";
  await api.saveVariant({
    id: variantId,
    productId: "map",
    title: "Folded",
    fulfilment: { kind: "physical" },
    taxClass: "standard",
    active: true,
    revision: null,
    idempotencyKey: "variant",
  });
  await api.savePrice({ ...market, variantId, amount: 800, active: true, idempotencyKey: "price" });
  await api.saveTax({
    ...market,
    country: "GB",
    mode: "inclusive",
    rates: { standard: 2000 },
    taxShipping: false,
    idempotencyKey: "tax",
  });
  await api.saveShipping({
    ...market,
    id: "post",
    kind: "shipping",
    label: "First class",
    amount: 250,
    freeAbove: 2000,
    active: true,
    idempotencyKey: "post",
  });
  const delivery = {
    variantId,
    delta: 20,
    reason: "Delivery",
    revision: null,
    idempotencyKey: "stock",
  };
  await api.adjustStock(delivery);
  await api.adjustStock(delivery);
  expect(await api.overview()).toMatchObject({
    products: [{ id: "map", title: "Harbour trail" }],
    variants: [{ id: variantId, productId: "map" }],
    prices: [{ variantId, amount: 800, currency: "GBP" }],
    taxes: [{ market: "uk", rates: { standard: 2000 } }],
    shipping: [{ label: "First class", amount: 250, freeAbove: 2000 }],
    stock: [{ variantId, available: 20 }],
  });
  expect(await api.stockChanges({ variantId })).toMatchObject([
    { kind: "adjustment", delta: 20, reason: "Delivery" },
  ]);
});

it("returns invalid for a discount whose end precedes its start", async () => {
  const api = await shop();
  const discount = {
    ...market,
    code: "SPRING",
    label: "Spring sale",
    active: true,
    benefit: { kind: "percent", basisPoints: 1500 },
    minimumSubtotal: 1000,
    startsAt: 2000,
    idempotencyKey: "spring",
  } as const;
  expect(await api.saveDiscount({ ...discount, endsAt: 1000 })).toEqual({ status: "invalid" });
  expect(await api.saveDiscount({ ...discount, endsAt: 3000 })).toMatchObject({ status: "saved" });
  expect((await api.overview()).discounts).toMatchObject([
    { code: "SPRING", benefit: { kind: "percent", basisPoints: 1500 }, endsAt: 3000 },
  ]);
});

it("shows gift card adjustments without revealing the gift code", async () => {
  const api = await shop();
  const giftCardId = "gift-1";
  const code = crypto.randomUUID();
  const issued = await api.issueGiftCard({
    id: giftCardId,
    currency: "GBP",
    code,
    amount: 2000,
    idempotencyKey: "issue",
  });
  assert(issued.status === "saved");
  await api.adjustGiftCard({
    giftCardId,
    revision: issued.revision,
    delta: -500,
    active: false,
    reason: "Correction",
    idempotencyKey: "correct",
  });
  const overview = await api.overview();
  const changes = await api.giftChanges({ giftCardId });
  expect(overview.giftCards).toMatchObject([{ id: giftCardId, balance: 1500, active: false }]);
  expect(changes).toMatchObject([
    { kind: "adjustment", delta: -500, reason: "Correction" },
    { kind: "issue", delta: 2000 },
  ]);
  expect(JSON.stringify({ issued, overview, changes })).not.toContain(code);
});
