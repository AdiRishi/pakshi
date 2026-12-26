import { useQueries, useQueryClient } from "@tanstack/react-query";

import { api, type Question } from "../../api.ts";
import { useSettled } from "../../components/use-settled.ts";
import type { Order } from "../data.ts";
import { canBookWith, type Courier } from "./data.ts";

export type Box = Question<"couriers.offers">["box"];
/** What somebody has packed. */
export interface Packed {
  readonly grams: number;
  readonly box: Box;
}

/** What the couriers would take for a parcel, the lowest price first. Nobody is asked before it is packed. */
export function usePrices(
  { id: order, address, buyer, phone }: Order,
  all: readonly Courier[],
  packed: Packed | null,
) {
  const client = useQueryClient();
  const couriers = all.filter(canBookWith);
  const now = JSON.stringify(packed);
  // Nobody has to press anything, so it asks once somebody stops typing.
  const settled = useSettled(now);
  const answers = useQueries({
    queries: couriers.map(({ id: courier }) => ({
      // With another address, each of them has another price.
      queryKey: ["couriers.offers", order, { address, name: buyer.name, phone }, courier, settled],
      enabled: packed !== null && settled === now,
      retry: false,
      staleTime: Infinity,
      gcTime: 0,
      queryFn: async () => {
        if (!packed) return [];
        // It names the booking too, so that two presses book one parcel.
        const id = crypto.randomUUID();
        const offers = await api.call("couriers.offers", { id, order, courier, ...packed });
        return offers.map((offer) => ({
          ...offer,
          key: `${courier}/${offer.service}`,
          booking: id,
        }));
      },
    })),
  });
  return {
    offers: answers
      .flatMap(({ data }) => data ?? [])
      .toSorted((one, other) => (one.price.$money?.[0] ?? 0) - (other.price.$money?.[0] ?? 0)),
    isAsking: packed !== null && (settled !== now || answers.some(({ isFetching }) => isFetching)),
    refusals: answers.flatMap(({ error, refetch }, index) =>
      error ? [{ courier: couriers[index]?.id ?? "", error, refetch }] : [],
    ),
    /** An offer can be booked a single time. */
    askAgain: () => client.resetQueries({ queryKey: ["couriers.offers", order] }),
  };
}
export type Offer = ReturnType<typeof usePrices>["offers"][number];
