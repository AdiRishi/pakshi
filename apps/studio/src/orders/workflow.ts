import type { OrderDelivery, OrderStatus, PaymentList, StaffOrder as Order } from "@pakshi/staff";

import { countryName } from "../store/catalogue.ts";

export const statuses = [
  "placed",
  "packed",
  "dispatched",
  "collected",
  "delivered",
  "partiallyReturned",
  "returned",
  "cancelled",
] as const satisfies readonly OrderStatus[];

export const paymentStatuses = [
  "pending",
  "paid",
  "undelivered",
  "expired",
  "rejected",
  "refunding",
  "refunded",
  "failed",
] as const satisfies readonly PaymentList["status"][];

/** Eight characters are enough to say aloud, and the search finds them. */
export function shortId(checkoutId: string) {
  return checkoutId.slice(0, 8).toUpperCase();
}

/** An address as it goes on a parcel. */
export function addressText(delivery: OrderDelivery, locale: string) {
  if (delivery.kind !== "shipping") return undefined;
  const { name, line1, line2, city, region, postalCode, country } = delivery.address;
  return [name, line1, line2, city, region, postalCode, countryName(country, locale)]
    .filter((line) => line !== undefined)
    .join("\n");
}

type Kind = Order["terms"]["delivery"]["kind"];

/** The stops an order makes on its way to the customer. */
export function stopsFor(kind: Kind) {
  return kind === "shipping"
    ? (["placed", "packed", "dispatched", "delivered"] as const)
    : (["placed", "packed", "collected"] as const);
}

/** How many stops an order has reached. A return happens after the last one. */
export function stopsReached(status: OrderStatus, kind: Kind) {
  const stops: readonly OrderStatus[] = stopsFor(kind);
  if (status === "cancelled") return 0;
  if (status === "returned" || status === "partiallyReturned") return stops.length;
  return stops.indexOf(status) + 1;
}

export function nextStep(status: OrderStatus, kind: Kind) {
  switch (status) {
    case "placed":
      return "pack";
    case "packed":
      return kind === "shipping" ? "dispatch" : "collect";
    case "dispatched":
      return "deliver";
    default:
      return undefined;
  }
}

export function beforeHandover(status: OrderStatus) {
  return status === "placed" || status === "packed";
}

export function returnedOf({ returned }: Pick<Order, "returned">, variantId: string) {
  return returned.find((line) => line.variantId === variantId)?.quantity ?? 0;
}

/** The goods a customer still has. Access has nothing to send back. */
export function returnable({
  status,
  terms,
  returned,
}: Pick<Order, "status" | "terms" | "returned">) {
  if (status !== "delivered" && status !== "collected" && status !== "partiallyReturned") return [];
  return terms.lines.flatMap((line) => {
    const left = line.quantity - returnedOf({ returned }, line.variantId);
    return line.kind === "physical" && left > 0 ? [{ ...line, left }] : [];
  });
}
