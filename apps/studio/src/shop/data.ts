import { infiniteQueryOptions } from "@tanstack/react-query";

import { api, type Answer } from "../api.ts";

export type Order = Answer<"orders.get">;
export type Slip = Answer<"orders.slips">[number];
export type ListedOrder = Answer<"orders.list">["items"][number];
export type OrderStatus = ListedOrder["status"];
export type Stock = Answer<"shop.stock">[number];
export type Code = Answer<"shop.codes">["items"][number];

/** The cursor of the first page. */
const start: string | null = null;

/** Whoever counts starts from the number on the page, so it must not be the one of this morning. */
export const followsSales = { refetchInterval: 30_000 };

export function lowStockQuery(atMost: number) {
  return infiniteQueryOptions({
    ...followsSales,
    queryKey: ["shop.low_stock", atMost],
    queryFn: ({ pageParam }) => api.call("shop.low_stock", { atMost, cursor: pageParam }),
    initialPageParam: start,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    select: ({ pages }) => pages.flatMap(({ items }) => items),
  });
}

export function codesQuery(search: string) {
  return infiniteQueryOptions({
    queryKey: ["shop.codes", search],
    queryFn: ({ pageParam }) => api.call("shop.codes", { search, cursor: pageParam }),
    initialPageParam: start,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    select: ({ pages }) => pages.flatMap(({ items }) => items),
  });
}
