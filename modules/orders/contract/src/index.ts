import { Schema } from "effect";

import { OrderQuantity, OrderTerms, RefundEvidence, StaffOrder } from "./orders.ts";

export * from "./orders.ts";

const { buyer, paymentId, checkoutId, currency, amount, orderId } = StaffOrder.fields;
const payment = { buyer, paymentId, checkoutId, currency, amount };

export const PaidOrder = Schema.Struct({ ...payment, terms: OrderTerms }).check(
  Schema.makeFilter(({ amount, terms }) => {
    const { lines, subtotal, discount, shipping, taxMode, tax, giftCard } = terms;
    if (!lines.some((line) => line.kind === "physical")) return false;
    if (new Set(lines.map((line) => line.variantId)).size !== lines.length) return false;
    let price = 0;
    let discounts = 0;
    for (const line of lines) {
      const gross = line.unitPrice * line.quantity;
      if ((line.discount ?? 0) > gross) return false;
      price += gross;
      discounts += line.discount ?? 0;
    }
    if (price !== subtotal || discounts > discount || discount > subtotal) return false;
    const total = subtotal - discount + shipping + (taxMode === "exclusive" ? tax : 0);
    return Number.isSafeInteger(total) && tax <= total && total - giftCard === amount;
  }),
);
export type PaidOrder = typeof PaidOrder.Type;

export const OrderRefund = Schema.Struct({
  ...payment,
  ...RefundEvidence.fields,
}).check(
  Schema.makeFilter(({ amount, refunded }) => refunded <= amount && (amount === 0 || refunded > 0)),
);
export type OrderRefund = typeof OrderRefund.Type;

export const StockRestoration = Schema.Struct({
  orderId,
  checkoutId,
  reference: OrderTerms.fields.reference,
  idempotencyKey: Schema.NonEmptyString,
  reason: Schema.Literals(["refund", "return"]),
  lines: Schema.Array(OrderQuantity).check(Schema.isNonEmpty()),
});
export type StockRestoration = typeof StockRestoration.Type;
