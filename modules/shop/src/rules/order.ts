/** How an order stands with its money: what it costs now against what the buyer has paid. */
export type PaymentState = "unpaid" | "part_paid" | "paid" | "to_refund";

export function paymentStateOf(total: number, netPaid: number): PaymentState {
  if (netPaid > total) return "to_refund";
  if (netPaid === total) return "paid";
  return netPaid > 0 ? "part_paid" : "unpaid";
}

export const parcelStates = ["packed", "sent", "delivered"] as const;
export type ParcelState = (typeof parcelStates)[number];
/** An order leaves in one parcel. Until that is on its way, all of it still has to be sent. */
export type FulfilmentState = "unsent" | "sent" | "delivered";

export const fulfilmentOf = (parcel: ParcelState | null): FulfilmentState =>
  parcel === null || parcel === "packed" ? "unsent" : parcel;
