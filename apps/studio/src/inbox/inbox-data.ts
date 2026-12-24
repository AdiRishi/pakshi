import { StaffError, type Channel, type InboxItem, type InboxPage } from "@pakshi/staff";
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";
import { getRouteApi, useNavigate, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { api, describeError, submissionQuery, unreadQuery } from "../api.ts";
import { toasts } from "../components/toasts.tsx";

const inboxRoute = getRouteApi("/inbox");
const inboxKey = ["inbox"];

export const desktop = matchMedia("(min-width: 64rem)");

export function useInboxFilters() {
  const search = inboxRoute.useSearch();
  const { q, form, status } = search;
  const filters = { ...(q && { q }), ...(form && { form }), ...(status && { status }) };
  return { search, filters };
}

export function useInbox() {
  const { search, filters } = useInboxFilters();
  const query = useInfiniteQuery({
    queryKey: [...inboxKey, search],
    queryFn: ({ pageParam }) =>
      api.forms("inbox", { ...filters, ...(pageParam && { cursor: pageParam }) }),
    initialPageParam: "",
    getNextPageParam: (page: InboxPage) => page.nextCursor,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  // Marks apply to the cached pages first, so an archived request leaves the list at once.
  const items = query.data?.pages
    .flatMap((page) => page.items)
    .filter(
      ({ archived }) => search.status === "all" || archived === (search.status === "archived"),
    );
  return { ...query, items, search };
}

/** Opens the request next to one that leaves the list. Small screens return to the list. */
export function useOpenNext(receipt: string) {
  const { items = [], search } = useInbox();
  const navigate = useNavigate();
  const index = items.findIndex((item) => item.receipt === receipt);
  const next = items[index + 1] ?? items[index - 1];
  return ({ replace = false } = {}) =>
    next && desktop.matches
      ? navigate({
          to: "/inbox/$receipt",
          params: { receipt: next.receipt },
          search,
          replace,
        })
      : navigate({ to: "/inbox", search, replace });
}

interface Mark {
  receipt: string;
  change: Partial<Pick<InboxItem, "read" | "archived">>;
}

function applyMark(client: QueryClient, { receipt, change }: Mark) {
  client.setQueriesData<InfiniteData<InboxPage>>(
    { queryKey: inboxKey },
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) => ({
          ...page,
          items: page.items.map((item) =>
            item.receipt === receipt ? { ...item, ...change } : item,
          ),
        })),
      },
  );
  client.setQueryData(
    submissionQuery(receipt).queryKey,
    (detail) => detail && { ...detail, ...change },
  );
}

export function useMark() {
  const { t } = useTranslation();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ receipt, change }: Mark) => {
      const { marked } = await api.forms("mark", { receipt, ...change });
      if (!marked) throw new StaffError(404);
    },
    onMutate: ({ receipt, change }) => {
      const detail = client.getQueryData(submissionQuery(receipt).queryKey);
      applyMark(client, { receipt, change });
      return (
        detail && {
          ...(change.read !== undefined && { read: detail.read }),
          ...(change.archived !== undefined && { archived: detail.archived }),
        }
      );
    },
    onSuccess: (_result, { change }) =>
      Promise.all([
        client.invalidateQueries({ queryKey: unreadQuery.queryKey }),
        change.archived !== undefined && client.invalidateQueries({ queryKey: inboxKey }),
      ]),
    onError: (error, { receipt }, previous) => {
      // Offline, the refetch below waits for the connection.
      if (previous) applyMark(client, { receipt, change: previous });
      toasts.add({
        type: "error",
        title: t("inbox.markFailed"),
        description: describeError(t, error),
      });
      return Promise.all([
        client.invalidateQueries({ queryKey: inboxKey }),
        client.invalidateQueries({ queryKey: submissionQuery(receipt).queryKey }),
      ]);
    },
  });
}

export function useDelete(receipt: string) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const router = useRouter();
  const openNext = useOpenNext(receipt);
  return useMutation({
    mutationFn: async () => {
      const { deleted } = await api.forms("delete", { receipt });
      if (!deleted) throw new StaffError(404);
    },
    onSuccess: async () => {
      toasts.add({ title: t("inbox.delete.done") });
      // A response that was already on its way could put the request back.
      await client.cancelQueries({ queryKey: inboxKey });
      if (router.matchRoute({ to: "/inbox/$receipt", params: { receipt } })) {
        await openNext({ replace: true });
        // The button that had the focus is gone.
        document.getElementById("content")?.focus();
      }
      client.removeQueries({ queryKey: submissionQuery(receipt).queryKey });
      client.setQueriesData<InfiniteData<InboxPage>>(
        { queryKey: inboxKey },
        (data) =>
          data && {
            ...data,
            pages: data.pages.map((page) => ({
              ...page,
              items: page.items.filter((item) => item.receipt !== receipt),
            })),
          },
      );
      await Promise.all([
        client.invalidateQueries({ queryKey: unreadQuery.queryKey }),
        client.invalidateQueries({ queryKey: inboxKey }),
      ]);
    },
    onError: (error) =>
      toasts.add({
        type: "error",
        title: t("inbox.delete.failed"),
        description: describeError(t, error),
      }),
  });
}

export function useRetryDelivery(receipt: string, channel: Channel) {
  const { t } = useTranslation();
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.forms("resend", { receipt, channel }),
    onSuccess: ({ resent }) => {
      toasts.add({
        title: t(resent ? `inbox.${channel}.resending` : `inbox.${channel}.resendNotNeeded`),
      });
      return Promise.all([
        client.invalidateQueries({ queryKey: submissionQuery(receipt).queryKey }),
        client.invalidateQueries({ queryKey: inboxKey }),
      ]);
    },
    onError: (error) =>
      toasts.add({
        type: "error",
        title: t(`inbox.${channel}.resendFailed`),
        description: describeError(t, error),
      }),
  });
}
