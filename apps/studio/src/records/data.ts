import { queryOptions, type QueryClient } from "@tanstack/react-query";

import { api, ask, type Answer, type Question } from "../api.ts";

export type SavedRecord = Answer<"records.open">["record"];

export const recordQuery = (collection: string, id: string) =>
  ask("records.open", { collection, id });

export const recordsQuery = (input: Question<"records.list">) =>
  queryOptions({
    queryKey: ["records.list", input],
    queryFn: ({ signal }) => api.call("records.list", input, { signal }),
  });

const lists = ["records.list", "records.open", "attention.waiting", "attention.list"];

/** After a change, everything that could show the old state is read again. */
export const refreshRecords = (client: QueryClient) =>
  client.invalidateQueries({
    predicate: ({ queryKey }) => lists.some((one) => one === queryKey[0]),
  });
