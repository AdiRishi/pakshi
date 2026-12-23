import type { OrderChange, OrderPage } from "@pakshi/staff";
import {
  keepPreviousData,
  queryOptions,
  skipToken,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { toasts } from "../components/toasts.tsx";

export type OrderItem = OrderPage["items"][number];

const ordersRoute = getRouteApi("/orders");
const listKey = ["orders", "list"];

export const orderQuery = (orderId: string) =>
  queryOptions({
    queryKey: ["orders", "order", orderId],
    queryFn: () => api.orders.get({ orderId }),
    refetchInterval: 60_000,
  });

/** The total an order reaches once the provider confirms every refund requested here. */
export const expectedRefundQuery = (orderId: string) =>
  queryOptions<number>({
    queryKey: ["orders", "refund", orderId],
    queryFn: skipToken,
    staleTime: Infinity,
    gcTime: Infinity,
  });

export function useOrderSearch() {
  return ordersRoute.useSearch();
}

export function useOrders() {
  const search = useOrderSearch();
  const { q, status } = search;
  const query = useInfiniteQuery({
    queryKey: [...listKey, search],
    queryFn: ({ pageParam }) =>
      api.orders.list({
        ...(q && { q }),
        ...(status && { status }),
        ...(pageParam && { cursor: pageParam }),
      }),
    initialPageParam: "",
    getNextPageParam: (page: OrderPage) => page.nextCursor,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  return { ...query, items: query.data?.pages.flatMap((page) => page.items) };
}

export function useRefreshOrder(orderId: string) {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: orderQuery(orderId).queryKey }),
      client.invalidateQueries({ queryKey: listKey }),
    ]);
}

/** Repeating a change with the same revision after a lost reply returns the first result. */
export function useOrderChange(orderId: string, onDone: () => void) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const refresh = useRefreshOrder(orderId);
  return useMutation({
    mutationFn: (change: OrderChange) => api.orders.update(change),
    onSuccess: async (result, change) => {
      if (result.status === "updated") {
        client.setQueryData(orderQuery(orderId).queryKey, result.order);
        toasts.add({ title: t(`orders.done.${change.action}`) });
        onDone();
      }
      await refresh();
    },
  });
}
