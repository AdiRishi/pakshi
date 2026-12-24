import type { StaffCollection } from "@pakshi/staff";
import { infiniteQueryOptions } from "@tanstack/react-query";

import { api } from "../api.ts";
import { queryFor, type RecordsView } from "./view.ts";

export const recordsKey = (collection: string) => ["records", collection] as const;

/** The days are worked out for each request, so "today" stays right in a tab left open. */
export const recordsQuery = (collection: StaffCollection, view: RecordsView) =>
  infiniteQueryOptions({
    queryKey: [...recordsKey(collection.name), "list", view],
    queryFn: ({ pageParam }) =>
      api.data("list", {
        ...queryFor(collection, view, new Date()),
        ...(pageParam && { cursor: pageParam }),
      }),
    initialPageParam: "",
    getNextPageParam: ({ nextCursor }) => nextCursor,
    staleTime: 0,
    refetchInterval: 60_000,
  });
