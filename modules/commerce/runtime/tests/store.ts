import { env } from "cloudflare:workers";
import { Effect } from "effect";

import * as Commerce from "../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

export const uk = { market: "uk", currency: "GBP" };
export const create = (idempotencyKey: string) => ({ revision: null, idempotencyKey });
export const product = {
  ...create("map"),
  id: "map",
  title: "Harbour map",
  description: "A trail map",
  active: true,
};
export const variant = {
  ...create("folded"),
  id: "folded",
  productId: product.id,
  title: "Folded",
  fulfilment: { kind: "physical" },
  active: true,
} satisfies Commerce.SaveVariant;
export const price = {
  ...create("price-map"),
  ...uk,
  variantId: variant.id,
  amount: 500,
  active: true,
};
export const tax = {
  ...create("uk-tax"),
  ...uk,
  country: "GB",
  mode: "exclusive",
  rateBps: 0,
  taxShipping: false,
} satisfies Commerce.SaveTax;
export const collection = {
  ...create("pickup"),
  ...uk,
  id: "pickup",
  label: "Collect at the clock tower",
  kind: "collection",
  active: true,
  amount: 0,
} satisfies Commerce.SaveShipping;
export const stock = {
  ...create("delivery"),
  variantId: variant.id,
  delta: 5,
  reason: "Supplier delivery",
};
export const gift = {
  id: "card-1",
  idempotencyKey: "issue-1",
  code: "9fab7299a3414b7ba0106caf1ebfdd48",
  amount: 300,
  currency: "GBP",
};

export const saved = Effect.fnUntraced(function* (action: Effect.Effect<Commerce.SaveResult>) {
  const result = yield* action;
  if (result.status !== "saved") throw new Error(result.status);
  return result.revision;
});

export const setup = Effect.fnUntraced(function* () {
  const shop = Commerce.makeCommerce({ db: env.DB });
  yield* shop.initialize();
  const { staff } = shop;
  const productRevision = yield* saved(staff.saveProduct(product));
  const variantRevision = yield* saved(staff.saveVariant(variant));
  const priceRevision = yield* saved(staff.savePrice(price));
  const stockRevision = yield* saved(staff.adjustStock(stock));
  const taxRevision = yield* saved(staff.saveTax(tax));
  const methodRevision = yield* saved(staff.saveShipping(collection));
  return {
    ...shop,
    productRevision,
    variantRevision,
    priceRevision,
    stockRevision,
    taxRevision,
    methodRevision,
  };
});
