import type { CommerceOptions, SaveResult } from "@pakshi/commerce-runtime";
import { Effect } from "effect";

import { buyer, customers, storefront, type Checkout, type Settings } from "./storefront.ts";

type Commerce = Checkout["commerce"];
type Orders = Checkout["orders"];

const create = (idempotencyKey: string) => ({ idempotencyKey, revision: null });
const market = { market: "uk", currency: "GBP" };
const active = true;
const variants = [
  { id: "map", title: "Printed map", amount: 500, fulfilment: { kind: "physical" } },
  {
    id: "audio",
    title: "Harbour Loop",
    amount: 800,
    fulfilment: { kind: "access", resource: "harbour-loop" },
  },
  {
    id: "beach",
    title: "Beach walk",
    amount: 400,
    fulfilment: { kind: "access", resource: "beach" },
  },
] as const;

const saved = Effect.fnUntraced(function* (effect: Effect.Effect<SaveResult, Error>) {
  const { status } = yield* effect;
  if (status !== "saved") throw new Error(status);
});

/** The same site with Commerce, five maps in stock, 10% added tax and £1 postage. */
export const shop = Effect.fnUntraced(function* (
  discounts: CommerceOptions["discounts"] = {},
  settings: Settings = {},
) {
  const site = yield* storefront({
    features: ["customers", "access", "subscriptions", "orders", "commerce"],
    discounts,
    ...settings,
  });
  const { commerce, orders } = site.checkout;
  const { staff } = commerce;
  for (const { id, title, amount, fulfilment } of variants) {
    const item = { ...create(id), id, title, active };
    yield* saved(staff.saveProduct({ ...item, description: title }));
    yield* saved(staff.saveVariant({ ...item, productId: id, fulfilment, taxClass: "standard" }));
    yield* saved(staff.savePrice({ ...create(id), ...market, variantId: id, amount, active }));
  }
  const stock = { variantId: "map", delta: 5, reason: "Stock delivery" };
  yield* saved(staff.adjustStock({ ...create("inventory"), ...stock }));
  yield* saved(
    staff.saveTax({
      ...create("tax"),
      ...market,
      country: "GB",
      mode: "exclusive",
      rates: { standard: 1000 },
      taxShipping: false,
    }),
  );
  yield* saved(
    staff.saveShipping({
      ...create("postage"),
      ...market,
      id: "post",
      label: "First class",
      kind: "shipping",
      active,
      amount: 100,
    }),
  );
  return { ...site, commerce, orders };
});

const address = {
  name: "Alex Walker",
  line1: "4 River St",
  city: "London",
  postalCode: "E1 2AB",
  country: "GB",
};
const giftCardCode = "d390f5439984400fa2c5b63df7e67109";

/** Two maps and two recordings for Kim, with some gift credit. */
export const basket = Effect.fnUntraced(function* (
  { commerce }: { readonly commerce: Commerce },
  credit = 300,
) {
  const { site, staff } = commerce;
  yield* saved(
    staff.issueGiftCard({
      id: "card",
      idempotencyKey: "gift",
      code: giftCardCode,
      amount: credit,
      currency: "GBP",
    }),
  );
  const cart = { buyer, cartId: "walks" };
  yield* saved(
    site.saveCart({
      ...market,
      ...cart,
      idempotencyKey: "basket",
      revision: null,
      giftCardCode,
      lines: [
        { variantId: "map", quantity: 2 },
        { variantId: "audio", quantity: 1 },
        { variantId: "beach", quantity: 1 },
      ],
      delivery: { methodId: "post", address },
    }),
  );
  return yield* quoteFor(commerce);
});

/** Prices the basket for the signed-in buyer, as the site's own operation does. */
export const quoteFor = Effect.fnUntraced(function* ({ site }: Commerce) {
  const customerId = yield* customers.resolve("kim");
  const result = yield* site.prepare({
    buyer,
    cartId: "walks",
    recipientId: customerId,
    customerId,
  });
  if (result.status !== "ready") throw new Error(JSON.stringify(result));
  return { source: "commerce", buyer, quoteId: result.quote.id };
});

export const orderFor = Effect.fnUntraced(function* ({ staff }: Orders, checkoutId: string) {
  const [order] = (yield* staff.list({ q: checkoutId })).items;
  const found = order && (yield* staff.get({ orderId: order.orderId }));
  if (!found) throw new Error("Missing order");
  return found;
});
