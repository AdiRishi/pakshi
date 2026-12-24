import type { Cart, Delivery, ShippingRule } from "@repo/commerce-contract";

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
