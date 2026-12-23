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

export function charges(net: number, rule: TaxRule, method: ShippingRule | undefined) {
  const shipping =
    !method || (method.freeAbove !== undefined && net >= method.freeAbove) ? 0 : method.amount;
  const subtotal = net + shipping;
  if (!Number.isSafeInteger(subtotal)) return null;
  const taxable = rule.taxShipping ? subtotal : net;
  const included = rule.mode === "inclusive";
  const tax = portion(taxable, rule.rateBps, included ? 10_000 + rule.rateBps : 10_000);
  const total = included ? subtotal : subtotal + tax;
  return Number.isSafeInteger(total) ? { shipping, tax, total } : null;
}
