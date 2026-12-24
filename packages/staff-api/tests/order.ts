import { makeOrders, type PaidOrder } from "@pakshi/orders-runtime";
import type { PaymentProvider, PaymentRequest, RefundRequest } from "@pakshi/payment-service";
import { makePayments } from "@pakshi/payments-runtime";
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
  },
};

export async function placeOrder() {
  const orders = makeOrders({ db: env.DB });
  await Effect.runPromise(orders.initialize());
  const orderId = await Effect.runPromise(orders.fulfil(sale));
  return { orders, orderId };
}

async function charge({ checkoutId, amount, currency }: PaymentRequest) {
  return {
    checkoutId,
    id: "session",
    paymentId: "payment-map",
    amount,
    currency,
    status: "paid",
  } as const;
}

async function refund({ reference, payment, amount }: RefundRequest) {
  return {
    id: reference,
    paymentId: payment.paymentId,
    currency: payment.currency,
    amount,
    status: "succeeded",
  } as const;
}

const merchant: PaymentProvider = {
  provider: "simulated",
  merchant: "walks",
  capabilities: [{ currency: "GBP", presentation: "hosted" }],
  start: charge,
  find: charge,
  read: charge,
  expire: charge,
  verify: async () => null,
  reversals: async () => [],
  refunds: { start: refund },
};

export async function paidOrder() {
  const orders = makeOrders({ db: env.DB });
  const payments = makePayments({
    db: env.DB,
    provider: merchant,
    fulfil: (purchase) => Effect.asVoid(orders.fulfil({ ...purchase, terms: sale.terms })),
    onRefund: orders.onRefund,
  });
  await Effect.runPromise(orders.initialize());
  await Effect.runPromise(payments.initialize());
  const checkout = await Effect.runPromise(
    payments.start({
      buyer: sale.buyer,
      idempotencyKey: "buy-map",
      offer: "map",
      title: "Map",
      amount: sale.amount,
      currency: sale.currency,
      presentation: "hosted",
      returnUrl: "https://walks.example.com/thanks",
      fulfilment: { kind: "order", reference: sale.terms.reference },
    }),
  );
  if (checkout.status !== "paid") throw new Error(checkout.status);
  await Effect.runPromise(payments.drain());
  return { orders, payments, checkoutId: checkout.checkoutId };
}
