import { infiniteQueryOptions, useQuery } from "@tanstack/react-query";

import { api, ask, type Question } from "../api.ts";

/** The cursor of the first page. */
const start: string | null = null;

export function peopleQuery(search: string | null) {
  return infiniteQueryOptions({
    queryKey: ["accounts.list", search],
    queryFn: ({ pageParam }) => api.call("accounts.list", { search, cursor: pageParam }),
    initialPageParam: start,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    select: ({ pages }) => pages.flatMap(({ items }) => items),
  });
}

export const personQuery = (id: string) => ask("accounts.open", { id });

/** What access opens instead of one entry: all of a collection, now and later. */
export const everything = "all";

/** What entries are called, also those in a part of Studio that this person doesn't have. */
export const useTitles = (entries: Question<"entries.titles">["entries"]) =>
  useQuery({ ...ask("entries.titles", { entries }), enabled: entries.length > 0 }).data ?? [];

/** What people call somebody who may never have told the site a name. */
export const nameOfPerson = ({ name, email }: { name: string | null; email: string | null }) =>
  name || email || "";
