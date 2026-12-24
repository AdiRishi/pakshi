import type { PageEntry } from "@pakshi/staff";
import { infiniteQueryOptions } from "@tanstack/react-query";

import { api } from "../api.ts";
import { queryFor, type PageView } from "./view.ts";

/** A change on one page can show on another page of the same module, as a title or a reference. */
export const pagesKey = ({ module }: Pick<PageEntry, "module">) => ["pages", module] as const;

/** The days are worked out for each request, so "today" stays right in a tab left open. */
export const rowsQuery = (page: PageEntry, view: PageView, timeZone: string | undefined) =>
  infiniteQueryOptions({
    queryKey: [...pagesKey(page), page.name, "list", view],
    queryFn: ({ pageParam }) =>
      api.page(page.module, page.name)("list", {
        ...queryFor(page, view, { now: Date.now(), timeZone }),
        ...(pageParam && { cursor: pageParam }),
      }),
    initialPageParam: "",
    getNextPageParam: ({ nextCursor }) => nextCursor,
    staleTime: 0,
    refetchInterval: 60_000,
  });
