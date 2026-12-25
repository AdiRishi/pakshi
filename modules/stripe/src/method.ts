import type { SavedMethod } from "@repo/payments/provider";

import type { PaymentMethod } from "./objects.ts";

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** Stripe charges a card later only through the customer that it belongs to. */
export function savedMethod({
  id,
  customer,
  type,
  card,
}: typeof PaymentMethod.Type): SavedMethod | null {
  if (customer === null) return null;
  return {
    reference: `${customer}/${id}`,
    label: card ? `${capital(card.brand)} ${card.last4}` : capital(type.replaceAll("_", " ")),
  };
}

export function partsOf({ reference }: SavedMethod) {
  const [customer = "", method = ""] = reference.split("/");
  return { customer, method };
}
