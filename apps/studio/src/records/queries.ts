import type { ListInput } from "@pakshi/staff";
import { infiniteQueryOptions } from "@tanstack/react-query";

import { api } from "../api.ts";

export const recordsKey = (collection: string) => ["records", collection] as const;

export const recordsQuery = (input: ListInput) =>
  infiniteQueryOptions({
    queryKey: [...recordsKey(input.collection), input],
    queryFn: ({ pageParam }) =>
      api.data("list", { ...input, ...(pageParam && { cursor: pageParam }) }),
    initialPageParam: "",
    getNextPageParam: ({ nextCursor }) => nextCursor,
    staleTime: 0,
    refetchInterval: 60_000,
  });
