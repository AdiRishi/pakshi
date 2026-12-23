import type { InboxItem, InboxPage } from "@pakshi/staff";
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { api, describeError, submissionQuery, unreadQuery } from "../api.ts";
import { toasts } from "../components/toasts.tsx";

const inboxRoute = getRouteApi("/inbox");
const inboxKey = ["inbox"];

export function useInbox() {
  const search = inboxRoute.useSearch();
  const { q, form, status } = search;
  const query = useInfiniteQuery({
    queryKey: [...inboxKey, search],
    queryFn: ({ pageParam }) =>
      api.inbox({
        ...(q && { q }),
        ...(form && { form }),
        ...(status && { status }),
        ...(pageParam && { cursor: pageParam }),
      }),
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

interface Mark {
  receipt: string;
  change: Partial<Pick<InboxItem, "read" | "archived">>;
}

export function useMark() {
  const { t } = useTranslation();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ receipt, change }: Mark) => api.mark(receipt, change),
    onMutate: ({ receipt, change }) => {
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
    },
    onSuccess: (_result, { change }) =>
      Promise.all([
        client.invalidateQueries({ queryKey: unreadQuery.queryKey }),
        change.archived !== undefined && client.invalidateQueries({ queryKey: inboxKey }),
      ]),
    onError: (error, { receipt }) => {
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

export function useRetryNotification(receipt: string) {
  const { t } = useTranslation();
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.retry(receipt),
    onSuccess: ({ retried }) => {
      toasts.add({ title: t(retried ? "inbox.resending" : "inbox.resendNotNeeded") });
      return Promise.all([
        client.invalidateQueries({ queryKey: submissionQuery(receipt).queryKey }),
        client.invalidateQueries({ queryKey: inboxKey }),
      ]);
    },
    onError: (error) =>
      toasts.add({
        type: "error",
        title: t("inbox.resendFailed"),
        description: describeError(t, error),
      }),
  });
}
