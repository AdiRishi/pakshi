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

/** The same for the lists of a collection: what fits its `todo`, and what staff have to approve. */
export function useWaitingIn(collection: string) {
  const { data } = useQuery(waitingQuery);
  const countOf = (show: string | undefined) =>
    data?.find(({ opens }) => opens.collection === collection && opens.show === show)?.count ?? 0;
  return data && { todo: countOf(undefined), review: countOf("for_review") };
}
