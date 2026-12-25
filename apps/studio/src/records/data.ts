import { infiniteQueryOptions, useQuery, type QueryClient } from "@tanstack/react-query";

import { api, ask, type Answer, type Question } from "../api.ts";
import { listingOf, pageSize, type ListView } from "../listing/view.ts";

export type SavedRecord = Answer<"records.open">["record"];
/** The cursor of the first page. */
const start: string | null = null;

type Show = Question<"records.list">["show"];

export const recordQuery = (collection: string, id: string) =>
  ask("records.open", { collection, id });

export function recordsQuery(collection: string, show: Show, view: ListView) {
  const input = { collection, show, ...listingOf(view) };
  return infiniteQueryOptions({
    queryKey: ["records.list", input],
    queryFn: ({ pageParam }) =>
      api.call("records.list", { ...input, limit: pageSize, cursor: pageParam }),
    initialPageParam: start,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    select: ({ pages }) => ({
      items: pages.flatMap(({ items }) => items),
      titles: pages.flatMap(({ titles }) => titles),
    }),
  });
}

const waitingQuery = { ...ask("records.count_waiting", {}), refetchInterval: 60_000 };
/** How many wait for staff in a form or in records. */
export const useWaitingIn = (collection: string) =>
  useQuery(waitingQuery).data?.find((one) => one.collection === collection)?.count ?? 0;

const lists = ["records.list", "records.open", "records.count_waiting", "attention.list"];

/** After a change, everything that could show the old state is read again. */
export const refreshRecords = (client: QueryClient) =>
  client.invalidateQueries({
    predicate: ({ queryKey }) => lists.some((one) => one === queryKey[0]),
  });
