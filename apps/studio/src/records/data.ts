import type { SearchFound } from "@repo/ui";
import { queryOptions, type QueryClient } from "@tanstack/react-query";

import { api, ask, meQuery, type Answer, type Question } from "../api.ts";
import { siteQuery, type Collection } from "../shell/site.ts";

export type SavedRecord = Answer<"records.open">["record"];

/** In a scoped collection, each record says what this person may do with it. */
export const canWith = (
  { can }: Pick<Collection, "can">,
  record: Pick<SavedRecord, "can">,
): NonNullable<SavedRecord["can"]> => record.can ?? can;

/** What a list offers. Its rows and the Runtime say which records it is for. */
export const canInList = ({
  can,
  canOnSome,
}: Pick<Collection, "can" | "canOnSome">): NonNullable<Collection["canOnSome"]> => canOnSome ?? can;

export const recordQuery = (collection: string, id: string) =>
  queryOptions({
    queryKey: ["records.open", { collection, id }],
    queryFn: ({ signal }) => api.call("records.open", { collection, id }, { signal }),
  });

export const recordsQuery = (input: Question<"records.list">) =>
  queryOptions({
    queryKey: ["records.list", input],
    queryFn: ({ signal }) => api.call("records.list", input, { signal }),
  });

export type Destinations = Pick<Question<"records.choices">, "collection" | "to" | "language">;

/** Where this person can add a record of a scoped collection, asked again for each new one. */
export const destinationsQuery = (asked: Destinations) => ({
  ...ask("records.choices", { ...asked, search: null, forCreate: true }),
  staleTime: Infinity,
  gcTime: 0,
});

export const searchDestinations =
  (asked: Destinations): SearchFound =>
  async (text, options) => {
    const input = { ...asked, search: text.trim() || null, forCreate: true };
    const found = await api.call("records.choices", input, options);
    return { items: found.map(({ id, title }) => ({ value: id, label: title })), hasMore: false };
  };

const lists = ["records.list", "records.open", "attention.waiting", "attention.list"];

/** After a change, everything that could show the old state is read again. */
export const refreshRecords = (client: QueryClient) =>
  client.invalidateQueries({
    predicate: ({ queryKey }) => lists.some((one) => one === queryKey[0]),
  });

/** The same after this person's assignments may have changed, with what they see of the site. */
export const refreshAccess = (client: QueryClient) =>
  Promise.all([
    refreshRecords(client),
    client.invalidateQueries({ queryKey: meQuery.queryKey }),
    client.invalidateQueries({ queryKey: siteQuery.queryKey }),
  ]);
