import { useQuery } from "@tanstack/react-query";

import { ask } from "../api.ts";

const waitingQuery = { ...ask("attention.waiting", {}), refetchInterval: 60_000 };

/** How much waits for this person in a place, or in one collection. Undefined until that is known. */
export function useWaiting(place: string, collection?: string) {
  const { data } = useQuery(waitingQuery);
  return (
    data &&
    (data.find(({ opens }) => opens.place === place && opens.collection === collection)?.count ?? 0)
  );
}
