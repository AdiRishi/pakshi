import { queryOptions, useQuery, type QueryClient } from "@tanstack/react-query";

import { api, ask, type Answer, type Question } from "../api.ts";

export type SavedRecord = Answer<"records.open">["record"];

export const recordQuery = (collection: string, id: string) =>
  ask("records.open", { collection, id });

export const recordsQuery = (input: Question<"records.list">) =>
  queryOptions({
    queryKey: ["records.list", input],
    queryFn: ({ signal }) => api.call("records.list", input, { signal }),
  });

const waitingQuery = { ...ask("records.count_waiting", {}), refetchInterval: 60_000 };
/** How many of these wait for staff. Undefined until that is known. */
export function useWaitingCount(collection: string) {
  const { data } = useQuery(waitingQuery);
  return data && (data.find((one) => one.collection === collection)?.count ?? 0);
}
export const useWaitingIn = (collection: string) => useWaitingCount(collection) ?? 0;

const lists = ["records.list", "records.open", "records.count_waiting", "attention.list"];

/** After a change, everything that could show the old state is read again. */
export const refreshRecords = (client: QueryClient) =>
  client.invalidateQueries({
    predicate: ({ queryKey }) => lists.some((one) => one === queryKey[0]),
  });
