import { infiniteQueryOptions, type QueryClient } from "@tanstack/react-query";

import { api, ask, type Question } from "../api.ts";
import { listingOf, pageSize, type ListView } from "../listing/view.ts";

/** The cursor of the first page. */
const start: string | null = null;

type Show = Question<"content.list">["show"];

export const entryQuery = (collection: string, id: string) =>
  ask("content.open", { collection, id });

export function entriesQuery(collection: string, language: string, show: Show, view: ListView) {
  const input = { collection, language, show, ...listingOf(view) };
  return infiniteQueryOptions({
    queryKey: ["content.list", input],
    queryFn: ({ pageParam }) =>
      api.call("content.list", { ...input, limit: pageSize, cursor: pageParam }),
    initialPageParam: start,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    select: ({ pages }) => ({
      items: pages.flatMap(({ items }) => items),
      titles: pages.flatMap(({ titles }) => titles),
    }),
  });
}

export function deletedQuery(collection: string, language: string) {
  return infiniteQueryOptions({
    queryKey: ["content.list_deleted", collection, language],
    queryFn: ({ pageParam }) =>
      api.call("content.list_deleted", { collection, language, cursor: pageParam }),
    initialPageParam: start,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    select: ({ pages }) => pages.flatMap(({ items }) => items),
  });
}

const lists = ["content.list", "content.list_deleted", "attention.list"];

export const refreshLists = (client: QueryClient) =>
  client.invalidateQueries({
    predicate: ({ queryKey }) => lists.some((one) => one === queryKey[0]),
  });
