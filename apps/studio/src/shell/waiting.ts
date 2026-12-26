import { useQuery } from "@tanstack/react-query";

import { ask, type Answer } from "../api.ts";

const waitingQuery = { ...ask("attention.waiting", {}), refetchInterval: 60_000 };

/** A place, or one collection, where something can wait for staff. */
export type Waits = Pick<Answer<"attention.waiting">[number]["opens"], "place" | "collection">;

/** How much waits for this person in all of these together. Undefined until that is known. */
export function useWaiting(places: readonly Waits[]) {
  const { data } = useQuery(waitingQuery);
  return data
    ?.filter(({ opens }) =>
      places.some(
        ({ place, collection }) => opens.place === place && opens.collection === collection,
      ),
    )
    .reduce((sum, { count }) => sum + (count ?? 0), 0);
}
