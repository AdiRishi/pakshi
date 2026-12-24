import { openDatabase } from "@repo/runtime-context";
import { env } from "cloudflare:workers";
import { sql } from "drizzle-orm";
import { Effect } from "effect";

import * as Commerce from "../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

export const database = openDatabase(env.DB);
export const commerce = (discounts: Commerce.CommerceOptions["discounts"] = {}) =>
  Commerce.makeCommerce({ db: env.DB, database, discounts });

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
  taxClass: "standard",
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
  rates: { standard: 0 },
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
  const shop = commerce();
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

export const owner = { buyer: "guest:session-1", cartId: "weekend" };
export const map = { variantId: variant.id, quantity: 1 };
export const audio = { variantId: "audio", quantity: 1 };
export const cart = {
  ...owner,
  ...create("save-cart"),
  ...uk,
  lines: [map],
  delivery: { methodId: collection.id },
};
export const address = {
  name: "Alex",
  line1: "17 Orchard Road",
  city: "London",
  postalCode: "E1 2AB",
  country: "GB",
};
export const shipping = {
  ...collection,
  ...create("postage"),
  id: "postage",
  label: "First class",
  kind: "shipping",
  amount: 250,
} satisfies Commerce.SaveShipping;

export const withAudio = Effect.fnUntraced(function* (
  staff: ReturnType<typeof Commerce.makeCommerce>["staff"],
) {
  yield* saved(
    staff.saveProduct({ ...product, ...create("walk"), id: "walk", title: "Harbour Loop" }),
  );
  yield* saved(
    staff.saveVariant({
      ...variant,
      ...create("audio"),
      id: audio.variantId,
      productId: "walk",
      title: "Audio",
      fulfilment: { kind: "access", resource: "harbour-loop" },
    }),
  );
  yield* saved(
    staff.savePrice({
      ...price,
      ...create("price-audio"),
      variantId: audio.variantId,
      amount: 800,
    }),
  );
});

export const ready = Effect.fnUntraced(function* (action: Effect.Effect<Commerce.PrepareResult>) {
  const result = yield* action;
  if (result.status !== "ready") throw new Error(JSON.stringify(result));
  return result.quote;
});

type Shop = ReturnType<typeof Commerce.makeCommerce>;
type Claim = Parameters<Shop["release"]>[0];

export const accepted = Effect.fnUntraced(function* (shop: Shop, claim: Claim) {
  const purchase = yield* shop.review(claim);
  return purchase?.state === "held" || purchase?.state === "paid" ? purchase.terms : null;
});

/** Closes a checkout and releases its holds in one batch, as Payments does. */
export const release = Effect.fnUntraced(function* (shop: Shop, claim: Claim, closed = true) {
  const [first, ...others] = yield* shop.release(claim, closed ? sql`1` : sql`0`);
  if (first) yield* database.batch([first, ...others]);
  return (yield* shop.review(claim))?.state === "released";
});
