import { infiniteQueryOptions, useQuery, type QueryClient } from "@tanstack/react-query";

import { api, ask, type Answer, type Question } from "../api.ts";

export type Order = Answer<"shop.order">;
export type Slip = Answer<"shop.slips">[number];
export type ListedOrder = Answer<"shop.orders">["items"][number];
export type OrderStatus = ListedOrder["status"];
export type Stock = Answer<"shop.stock">[number];
export type Delivery = Answer<"shop.deliveries">[number];
export type Code = Answer<"shop.codes">["items"][number];

/** The cursor of the first page. */
const start: string | null = null;

export function ordersQuery(input: Omit<Question<"shop.orders">, "cursor">) {
  return infiniteQueryOptions({
    queryKey: ["shop.orders", input],
    queryFn: ({ pageParam }) => api.call("shop.orders", { ...input, cursor: pageParam }),
    initialPageParam: start,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    select: ({ pages }) => pages.flatMap(({ items }) => items),
  });
}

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

/** How many orders there are in each state. */
export const useOrderCounts = () =>
  useQuery({ ...ask("shop.count_orders", {}), refetchInterval: 60_000 }).data;

/** After a change, everything that could show the old state is read again. */
export const refreshShopAndMoney = (client: QueryClient) =>
  client.invalidateQueries({
    predicate: ({ queryKey: [name] }) => /^(?:shop|money|attention)\./u.test(String(name)),
  });
