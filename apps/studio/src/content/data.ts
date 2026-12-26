import { infiniteQueryOptions, queryOptions, type QueryClient } from "@tanstack/react-query";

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

/** One page of a list. A new question ends the one before. */
export const entriesPage = (input: Question<"content.list">) =>
  queryOptions({
    queryKey: ["content.list", input],
    queryFn: ({ signal }) => api.call("content.list", input, { signal }),
  });

export const deletedQuery = (input: Question<"content.list_deleted">) =>
  ask("content.list_deleted", input);

const lists = ["content.list", "content.list_deleted", "attention.list"];

export const refreshLists = (client: QueryClient) =>
  client.invalidateQueries({
    predicate: ({ queryKey }) => lists.some((one) => one === queryKey[0]),
  });
