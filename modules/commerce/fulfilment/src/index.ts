import type { Cart, Delivery, ShippingRule, TaxRule } from "@repo/commerce-contract";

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

/** Splits an amount in proportion to the weights. The parts add up to the amount. */
export function allocate(amount: number, weights: readonly number[]) {
  const total = weights.reduce((sum, weight) => sum + BigInt(weight), 0n);
  if (total === 0n) return weights.map((_, index) => (index === 0 ? amount : 0));
  const parts = weights.map((weight, index) => {
    const share = BigInt(amount) * BigInt(weight);
    return { index, part: Number(share / total), rest: share % total };
  });
  const missing = amount - parts.reduce((sum, { part }) => sum + part, 0);
  const largest = parts.toSorted((a, b) => (a.rest === b.rest ? 0 : a.rest > b.rest ? -1 : 1));
  for (const entry of largest.slice(0, missing)) entry.part++;
  return parts.map(({ part }) => part);
}

/** The tax inside an inclusive price, or the tax to add to an exclusive one. */
export function taxOn(amount: number, mode: TaxRule["mode"], rateBps: number) {
  return portion(amount, rateBps, mode === "inclusive" ? 10_000 + rateBps : 10_000);
}
