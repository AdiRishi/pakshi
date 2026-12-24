import { env } from "cloudflare:workers";
import { Effect } from "effect";

import * as Orders from "../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      RESTORED: D1Database;
    }
  }
}

const plain = { discount: 0, discountLabel: null, promotion: 0, rateBps: 0, tax: 0 };

export const map: Orders.PaidOrder = {
  buyer: "guest:harbour",
  checkoutId: "checkout-1",
  paymentId: "pay-1",
  amount: 800,
  currency: "GBP",
  terms: {
    reference: "printed-map",
    lines: [
      {
        ...plain,
        variantId: "map",
        kind: "physical",
        title: "Printed map",
        unitPrice: 800,
        quantity: 1,
        rateBps: 1429,
        tax: 100,
        total: 800,
      },
    ],
    delivery: { kind: "collection", label: "Clock tower" },
    subtotal: 800,
    discount: 0,
    shipping: 0,
    shippingTax: 0,
    tax: 100,
    taxMode: "inclusive",
    giftCard: 0,
    stockedBy: "commerce",
  },
};

export const parcel: Orders.PaidOrder = {
  buyer: "user:robin",
  checkoutId: "checkout-2",
  paymentId: "pay-2",
  amount: 2850,
  currency: "GBP",
  terms: {
    reference: "quote-7",
    lines: [
      {
        ...plain,
        variantId: "audio",
        kind: "access",
        title: "Harbour Loop",
        quantity: 1,
        unitPrice: 800,
        tax: 80,
        total: 880,
      },
      {
        ...plain,
        variantId: "map",
        kind: "physical",
        title: "Printed map",
        quantity: 2,
        unitPrice: 800,
        discount: 200,
        discountLabel: "Pair",
        promotion: 1,
        tax: 140,
        total: 1539,
      },
      {
        ...plain,
        variantId: "guide",
        kind: "physical",
        title: "Guidebook",
        quantity: 1,
        unitPrice: 400,
        total: 400,
      },
    ],
    delivery: {
      kind: "shipping",
      label: "First class",
      address: {
        name: "Robin Cooper",
        line1: "4 River St",
        city: "London",
        postalCode: "E1 1AB",
        country: "GB",
      },
    },
    subtotal: 2800,
    discount: 201,
    shipping: 301,
    shippingTax: 30,
    tax: 250,
    taxMode: "exclusive",
    giftCard: 300,
    stockedBy: "commerce",
  },
};

export const setup = Effect.gen(function* () {
  const orders = Orders.makeOrders({ db: env.DB });
  yield* orders.initialize();
  return orders;
});

export const withStock = Effect.gen(function* () {
  const receipts = new Map<string, Orders.StockRestoration>();
  const orders = Orders.makeOrders({
    db: env.DB,
    restoreStock: (request) =>
      Effect.sync(() => {
        receipts.set(request.idempotencyKey, request);
      }),
  });
  yield* orders.initialize();
  return { orders, restored: () => [...receipts.values()] };
});

type Runtime = ReturnType<typeof Orders.makeOrders>;

export const place = Effect.fnUntraced(function* (orders: Runtime, receipt: Orders.PaidOrder) {
  const orderId = yield* orders.fulfil(receipt);
  const order = yield* orders.staff.get({ orderId });
  if (!order) throw new Error("Missing paid order");
  return order;
});

export function edit({ orderId, revision }: Orders.StaffOrder) {
  return { orderId, revision };
}

export const update = Effect.fnUntraced(function* (orders: Runtime, change: Orders.OrderChange) {
  const result = yield* orders.staff.update(change);
  if (result.status !== "updated") throw new Error(result.status);
  return result.order;
});
