import { partOf, shares } from "@repo/invoices/rules";

/*
 * What an order costs. All amounts are whole smallest units of one currency, such as pence.
 *
 * 1. A price includes the tax, wherever the order goes.
 * 2. A code takes something off the things in the order, and never off the delivery.
 * 3. What it takes off is shared between the lines by what they cost. So each line has one amount,
 *    which the buyer sees, and which goes back when the things do.
 * 4. Delivery costs what staff set. It is free once the things cost enough, after the code.
 * 5. Whatever doesn't come out even is rounded once, half up. What is shared always adds up to
 *    exactly what there was.
 */

export interface Thing {
  /** For one of them. */
  readonly price: number;
  readonly quantity: number;
}

/** What a code takes off: whole percent, or an amount. */
export type Discount = { readonly percent: number } | { readonly amount: number };

export interface DeliveryPrice {
  readonly price: number;
  /** What the things have to cost for a free delivery. `null` if it never is. */
  readonly freeFrom: number | null;
}

export const priceOfThings = (things: readonly Thing[]) =>
  things.reduce((sum, { price, quantity }) => sum + price * quantity, 0);

/** Never more than there is to take it off. */
const discountOn = (subtotal: number, discount: Discount | null) => {
  if (!discount) return 0;
  return "percent" in discount
    ? partOf(subtotal, discount.percent, 100)
    : Math.min(subtotal, discount.amount);
};

/** Works out what the buyer pays. `lines` has one amount for each line, after the discount. */
export function totalsOf(
  things: readonly Thing[],
  discount: Discount | null,
  delivery: DeliveryPrice | null,
) {
  const subtotal = priceOfThings(things);
  const taken = discountOn(subtotal, discount);
  const prices = things.map(({ price, quantity }) => price * quantity);
  const off = subtotal > 0 ? shares(taken, prices) : prices;
  const lines = prices.map((whole, index) => whole - (off[index] ?? 0));
  const isFree = delivery?.freeFrom != null && subtotal - taken >= delivery.freeFrom;
  const deliveryPrice = delivery && !isFree ? delivery.price : 0;
  return {
    subtotal,
    discount: taken,
    lines,
    delivery: deliveryPrice,
    total: subtotal - taken + deliveryPrice,
  };
}
