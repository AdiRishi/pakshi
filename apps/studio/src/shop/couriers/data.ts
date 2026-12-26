import { queryOptions, useQuery } from "@tanstack/react-query";

import { api, type Answer } from "../../api.ts";
import { useSite } from "../../shell/site.ts";
import type { Order } from "../data.ts";

export const couriersQuery = queryOptions({
  queryKey: ["couriers.all"],
  queryFn: () => api.call("couriers.all", {}),
  staleTime: 5 * 60_000,
});
export type Couriers = Answer<"couriers.all">;
export type Courier = Couriers["couriers"][number];

/** What was booked for an order, and what its next parcel probably is. */
export const packingQuery = (order: Order) =>
  queryOptions({
    queryKey: [
      "couriers.of_order",
      order.id,
      order.lines,
      order.label,
      order.address,
      order.buyer.name,
      order.phone,
    ],
    queryFn: () => api.call("couriers.of_order", { order: order.id }),
    // It changes at the courier, and nobody here hears of it.
    refetchInterval: ({ state: { data } }) =>
      data?.bookings.some(({ state }) => state === "asked" || state === "cancelling")
        ? 5000
        : false,
  });
export type Packing = Answer<"couriers.of_order">;
export type Booking = Packing["bookings"][number];

/** The label that waits for its parcel, or may be about to. An order has one at most. */
export const waitingOf = ({ bookings }: Packing) =>
  bookings.find(
    ({ state, parcel }) =>
      parcel === null && (state === "asked" || state === "booked" || state === "cancelling"),
  );

/** Staff can't ask for a price without a key and an address. */
export const canBookWith = ({ state }: Courier) =>
  state !== "missing" && state !== "refused" && state !== "test";
export const isSetUp = ({ couriers, sender }: Couriers) =>
  sender !== null && couriers.some(canBookWith);

/** What was booked for an order, for a page that shows it beside something else. */
export function usePacking(order: Order, enabled: boolean) {
  const { shop } = useSite();
  return useQuery({
    ...packingQuery(order),
    enabled: enabled && Boolean(shop?.hasCouriers),
  }).data;
}
