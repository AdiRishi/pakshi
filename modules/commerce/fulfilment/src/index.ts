import type { Cart, Delivery, QuoteLine, ShippingRule, TaxRule } from "@repo/commerce-contract";

export function delivery(
  cart: Cart,
  method: ShippingRule | undefined,
  country: string,
): Delivery | "delivery" | "address" | "unavailable" {
  if (!cart.delivery) return "delivery";
  if (!method) return "unavailable";
  const selected = { methodId: method.id, label: method.label, revision: method.revision };
  if (method.kind === "collection") return { ...selected, kind: "collection" };
  const { address } = cart.delivery;
  if (!address) return "address";
  if (address.country !== country) return "unavailable";
  return { ...selected, kind: "shipping", address };
}

// Multiplication can exceed the safe integer range even when the rounded result fits.
export function portion(amount: number, basisPoints: number, denominator = 10_000) {
  const divisor = BigInt(denominator);
  return Number((BigInt(amount) * BigInt(basisPoints) + divisor / 2n) / divisor);
}

/**
 * Splits an amount in proportion to the weights. The parts add up to the amount.
 * Keys settle a tie, so the order of the weights never changes a part.
 */
export function allocate<Key extends string | number>(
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
export function taxOn(amount: number, mode: TaxRule["mode"], rateBps: number) {
  return portion(amount, rateBps, mode === "inclusive" ? 10_000 + rateBps : 10_000);
}

/** Taxes the delivery fee like the goods it delivers, once per rate so that splitting a basket adds no rounding. */
export function deliveryTax(
  fee: number,
  mode: TaxRule["mode"],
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
