import type { SaveResult } from "@pakshi/commerce-runtime";
import { Effect } from "effect";

import type { Checkout } from "../src/checkout.ts";
import { buyer } from "./storefront.ts";

const create = (idempotencyKey: string) => ({ idempotencyKey, revision: null });
const market = { market: "uk", currency: "GBP" };
const address = {
  name: "Alex Walker",
  line1: "4 River St",
  city: "London",
  postalCode: "E1 2AB",
  country: "GB",
};
export const giftCardCode = "d390f5439984400fa2c5b63df7e67109";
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

const saved = Effect.fnUntraced(function* (effect: Effect.Effect<SaveResult>) {
  const result = yield* effect;
  if (result.status !== "saved") throw new Error(result.status);
  return result.revision;
});

export const stockShop = Effect.fnUntraced(function* (checkout: Checkout, credit = 300) {
  const { staff } = checkout.commerce;
  for (const { id, title, amount, fulfilment } of variants) {
    yield* saved(
      staff.saveProduct({
        ...create("product-" + id),
        id,
        title,
        description: title,
        active: true,
      }),
    );
    yield* saved(
      staff.saveVariant({
        ...create("variant-" + id),
        id,
        title,
        productId: id,
        fulfilment,
        taxClass: "standard",
        active: true,
      }),
    );
    yield* saved(
      staff.savePrice({
        ...create("price-" + id),
        ...market,
        variantId: id,
        amount,
        active: true,
      }),
    );
  }
  yield* saved(
    staff.adjustStock({
      ...create("inventory"),
      variantId: "map",
      delta: 5,
      reason: "Stock delivery",
    }),
  );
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
      active: true,
      amount: 100,
    }),
  );
  yield* saved(
    staff.issueGiftCard({
      id: "card",
      idempotencyKey: "gift",
      code: giftCardCode,
      amount: credit,
      currency: "GBP",
    }),
  );
});

export const mixedCart = Effect.fnUntraced(function* (checkout: Checkout, owner = buyer) {
  const { site } = checkout.commerce;
  const cart = { buyer: owner, cartId: "walks" };
  yield* saved(
    site.saveCart({
      ...create("basket"),
      ...market,
      ...cart,
      giftCardCode,
      lines: [
        { variantId: "map", quantity: 2 },
        { variantId: "audio", quantity: 1 },
        { variantId: "beach", quantity: 1 },
      ],
      delivery: { methodId: "post", address },
    }),
  );
  const recipientId = yield* checkout.customers.resolve("kim");
  const customerId = yield* checkout.customers.resolve("alex");
  const result = yield* site.prepare({ ...cart, recipientId, customerId });
  if (result.status !== "ready") throw new Error(JSON.stringify(result));
  return { buyer: owner, quoteId: result.quote.id, recipientId, customerId };
});

export const basket = Effect.fnUntraced(function* (checkout: Checkout, credit = 300) {
  yield* stockShop(checkout, credit);
  return yield* mixedCart(checkout);
});

export const orderFor = Effect.fnUntraced(function* (checkout: Checkout, checkoutId: string) {
  const order = yield* checkout.orders.site.byCheckout({ checkoutId }, buyer);
  if (!order) throw new Error("Missing order");
  const staff = yield* checkout.orders.staff.get({ orderId: order.orderId });
  if (!staff) throw new Error("Missing staff order");
  return staff;
});
