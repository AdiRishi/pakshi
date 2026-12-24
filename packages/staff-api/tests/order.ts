import { makeOrders, type PaidOrder } from "@pakshi/orders-runtime";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";

const sale: PaidOrder = {
  buyer: "guest:123",
  checkoutId: "checkout-map",
  paymentId: "payment-map",
  amount: 800,
  currency: "GBP",
  terms: {
    reference: "folded-map",
    lines: [
      {
        variantId: "map",
        kind: "physical",
        title: "Map",
        unitPrice: 800,
        quantity: 1,
        discount: 0,
        discountLabel: null,
        promotion: 0,
        rateBps: 0,
        tax: 0,
        total: 800,
      },
    ],
    delivery: {
      kind: "shipping",
      label: "Standard",
      address: {
        name: "Robin Cooper",
        line1: "4 River St",
        city: "London",
        postalCode: "E1 1AB",
        country: "GB",
      },
    },
    subtotal: 800,
    discount: 0,
    shipping: 0,
    shippingTax: 0,
    tax: 0,
    taxMode: "inclusive",
    giftCard: 0,
    stockedBy: null,
  },
};

export async function placeOrder() {
  const orders = makeOrders({ db: env.DB });
  await Effect.runPromise(orders.initialize());
  const orderId = await Effect.runPromise(orders.fulfil(sale));
  return { orders, orderId };
}
