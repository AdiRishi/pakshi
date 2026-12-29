import type { Answer } from "../api.ts";
import { useCan } from "../shell/me.ts";

export type Order = Answer<"orders.get">;
export type Slip = Answer<"orders.slips">[number];
export type ListedOrder = Answer<"orders.list">["items"][number];
export type OrderStatus = ListedOrder["status"];
export type Stock = Answer<"stock.of">[number];

/** Whoever counts starts from the number on the page, so it must not be the one of this morning. */
export const followsSales = { refetchInterval: 30_000 };

export function useBuyerContacts() {
  const can = useCan();
  return can("orders.edit") || can("people.read");
}
