import { Array } from "effect";

import type { Quote, QuoteLine } from "./index.ts";

// Multiplication can exceed the safe integer range even when the rounded result fits.
export function portion(amount: number, basisPoints: number, denominator = 10_000) {
  const divisor = BigInt(denominator);
  return Number((BigInt(amount) * BigInt(basisPoints) + divisor / 2n) / divisor);
}

/**
 * Splits an amount in proportion to the weights. The parts add up to the amount.
 * Keys settle a tie, so the order of the weights never changes a part.
 */
function allocate<Key extends string | number>(
  amount: number,
  weights: ReadonlyMap<Key, number>,
): Map<Key, number> {
  const total = [...weights.values()].reduce((sum, weight) => sum + BigInt(weight), 0n);
  const sorted = [...weights].toSorted(([left], [right]) => (left < right ? -1 : 1));
  if (total === 0n) return new Map(sorted.map(([key], index) => [key, index === 0 ? amount : 0]));
  const parts = sorted.map(([key, weight]) => {
    const share = BigInt(amount) * BigInt(weight);
    return { key, part: Number(share / total), rest: share % total };
  });
  const missing = amount - parts.reduce((sum, { part }) => sum + part, 0);
  const largest = parts.toSorted((a, b) => (a.rest === b.rest ? 0 : a.rest > b.rest ? -1 : 1));
  for (const entry of largest.slice(0, missing)) entry.part++;
  return new Map(parts.map(({ key, part }) => [key, part]));
}

/** The tax inside an inclusive price, or the tax to add to an exclusive one. */
function taxOn(amount: number, mode: Quote["taxMode"], rateBps: number) {
  return portion(amount, rateBps, mode === "inclusive" ? 10_000 + rateBps : 10_000);
}

/** Taxes the delivery fee like the goods it delivers, once per rate so that splitting a basket adds no rounding. */
function deliveryTax(
  fee: number,
  mode: Quote["taxMode"],
  goods: readonly Pick<QuoteLine, "rateBps" | "unitPrice" | "quantity" | "total">[],
) {
  // Goods that a promotion made free still set the rate, by their price before it.
  const free = goods.every(({ total }) => total === 0);
  const values = new Map<number, number>();
  for (const { rateBps, unitPrice, quantity, total } of goods) {
    const value = free ? unitPrice * quantity : total;
    values.set(rateBps, (values.get(rateBps) ?? 0) + value);
  }
  return [...allocate(fee, values)].reduce(
    (sum, [rate, share]) => sum + taxOn(share, mode, rate),
    0,
  );
}

type Item = Omit<QuoteLine, "promotion" | "tax" | "total">;

interface Charges {
  readonly taxMode: Quote["taxMode"];
  readonly promotion?: number;
  readonly shipping?: number;
  readonly taxShipping?: boolean;
}

/** Prices and taxes each line. Returns null when the total isn't an exact integer. */
export function price<Line extends Item>(
  items: Array.NonEmptyReadonlyArray<Line>,
  { taxMode, promotion = 0, shipping = 0, taxShipping = false }: Charges,
) {
  const added = (tax: number) => (taxMode === "exclusive" ? tax : 0);
  const goods = new Map(
    items.map((item) => [item.variantId, item.unitPrice * item.quantity - item.discount]),
  );
  const shares = allocate(promotion, goods);
  const lines = Array.map(items, (item) => {
    const share = shares.get(item.variantId) ?? 0;
    const net = item.unitPrice * item.quantity - item.discount - share;
    const tax = taxOn(net, taxMode, item.rateBps);
    return { ...item, promotion: share, tax, total: net + added(tax) };
  });
  const shippingTax = deliveryTax(
    taxShipping ? shipping : 0,
    taxMode,
    lines.filter((line) => line.fulfilment.kind === "physical"),
  );
  const sum = (value: (line: (typeof lines)[number]) => number) =>
    lines.reduce((total, line) => total + value(line), 0);
  const total = sum((line) => line.total) + shipping + added(shippingTax);
  if (!Number.isSafeInteger(total)) return null;
  return {
    lines,
    taxMode,
    subtotal: sum((line) => line.unitPrice * line.quantity),
    discount: sum((line) => line.discount + line.promotion),
    shipping,
    shippingTax,
    tax: sum((line) => line.tax) + shippingTax,
    total,
  };
}
