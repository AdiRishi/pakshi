import type { OrderChange, OrderPage, PaymentSummary } from "@pakshi/staff";
import {
  keepPreviousData,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { toasts } from "../components/toasts.tsx";
import { refundOutstanding } from "./refunds.ts";

export type OrderItem = OrderPage["items"][number];

const ordersRoute = getRouteApi("/orders");
const listKey = ["orders", "list"];
const paymentsRoute = getRouteApi("/payments");

export const orderQuery = (orderId: string) =>
  queryOptions({
    queryKey: ["orders", "order", orderId],
    queryFn: () => api.orders("get", { orderId }),
    staleTime: 0,
    refetchInterval: ({ state: { data } }) =>
      data &&
      (refundOutstanding(data.balance) ||
        data.stockReturn === "pending" ||
        data.delivery === "pending")
        ? 5_000
        : 60_000,
  });

export const paymentQuery = (checkoutId: string) =>
  queryOptions({
    queryKey: ["payments", "payment", checkoutId],
    queryFn: () => api.payments("get", { checkoutId }),
    staleTime: 0,
    refetchInterval: ({ state: { data } }) =>
      data &&
      (data.status === "pending" || data.delivery === "pending" || refundOutstanding(data.balance))
        ? 5_000
        : 60_000,
  });

export function usePaymentSearch() {
  return paymentsRoute.useSearch();
}

export function useOrderSearch() {
  return ordersRoute.useSearch();
}

type ListFilter =
  | { area: "orders"; search: ReturnType<typeof useOrderSearch> }
  | { area: "payments"; search: ReturnType<typeof usePaymentSearch> };

interface Page {
  readonly items: readonly (OrderItem | PaymentSummary)[];
  readonly nextCursor: string | null;
}

export function useSales({ area, search }: ListFilter) {
  const query = useInfiniteQuery({
    queryKey: [area, "list", search],
    queryFn: ({ pageParam }): Promise<Page> => {
      const page = { ...(search.q && { q: search.q }), ...(pageParam && { cursor: pageParam }) };
      return area === "orders"
        ? api.orders("list", { ...page, ...(search.status && { status: search.status }) })
        : api.payments("list", { ...page, ...(search.status && { status: search.status }) });
    },
    initialPageParam: "",
    getNextPageParam: (page: Page) => page.nextCursor,
    placeholderData: keepPreviousData,
    refetchInterval: ({ state }) =>
      state.data?.pages.some((page) =>
        page.items.some((item) => item.status === "pending" || refundOutstanding(item.balance)),
      )
        ? 10_000
        : 60_000,
  });
  return { ...query, items: query.data?.pages.flatMap((page) => page.items) };
}

/** Repeating a change with the same revision after a lost reply returns the first result. */
export function useOrderChange(orderId: string, onDone: () => void) {
  const { t } = useTranslation();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: OrderChange) => api.orders("update", change),
    onSuccess: async (result, change) => {
      if (result.status === "updated") {
        client.setQueryData(orderQuery(orderId).queryKey, result.order);
        toasts.add({ title: t(`orders.done.${change.action}`) });
        onDone();
      }
      await Promise.all([
        client.invalidateQueries({ queryKey: orderQuery(orderId).queryKey }),
        client.invalidateQueries({ queryKey: listKey }),
      ]);
    },
  });
}

/** Tries a delivery that the Runtime has given up on again. */
export function useDelivery(checkoutId: string) {
  const { t } = useTranslation();
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.payments("deliver", { checkoutId }),
    onSuccess: ({ started }) =>
      toasts.add({ title: t(started ? "payments.delivery.started" : "payments.delivery.running") }),
    onError: (error) => toasts.add({ title: describeError(t, error) }),
    onSettled: () =>
      Promise.all(
        ["orders", "payments"].map((key) => client.invalidateQueries({ queryKey: [key] })),
      ),
  });
}
