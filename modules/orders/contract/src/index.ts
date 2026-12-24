import * as Schema from "effect/Schema";

import { OrderQuantity, OrderTerms, StaffOrder } from "./orders.ts";

export * from "./orders.ts";

const { buyer, paymentId, checkoutId, currency, amount, orderId } = StaffOrder.fields;
const payment = { buyer, paymentId, checkoutId, currency, amount };

export const PaidOrder = Schema.Struct({ ...payment, terms: OrderTerms }).check(
  Schema.makeFilter(({ amount, terms }) => {
    const { lines, subtotal, discount, shipping, shippingTax, taxMode, tax, giftCard } = terms;
    if (!lines.some((line) => line.kind === "physical")) return false;
    if (new Set(lines.map((line) => line.variantId)).size !== lines.length) return false;
    const added = (amount: number) => (taxMode === "exclusive" ? amount : 0);
    const sums = { price: 0, savings: 0, tax: shippingTax, total: shipping + added(shippingTax) };
    for (const line of lines) {
      const gross = line.unitPrice * line.quantity;
      const savings = line.discount + line.promotion;
      if (line.total !== gross - savings + added(line.tax) || line.tax > line.total) return false;
      sums.price += gross;
      sums.savings += savings;
      sums.tax += line.tax;
      sums.total += line.total;
    }
    return (
      Number.isSafeInteger(sums.total) &&
      sums.price === subtotal &&
      sums.savings === discount &&
      sums.tax === tax &&
      sums.total - giftCard === amount
    );
  }),
);
export type PaidOrder = typeof PaidOrder.Type;

export const OrderRefund = Schema.Struct({
  ...payment,
  /** The total returned to the buyer in minor units, including lost disputes. */
  refunded: Schema.Natural,
  /** Goes up each time the total changes, so a late message with an older total is ignored. */
  change: Schema.Natural,
}).check(Schema.makeFilter(({ amount, refunded }) => refunded <= amount));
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
