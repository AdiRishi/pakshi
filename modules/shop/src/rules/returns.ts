import type { ReturnRequests } from "../contract/returns.ts";

/**
 * What the buyer hears about a request. One that ended after some items arrived isn't declined for
 * those, and their refund still loses the shipping cost. Cancelling the order gives back everything.
 */
export function toldOf(
  { state, things }: Pick<ReturnRequests["requests"][number], "state" | "things">,
  isCancelled: boolean,
) {
  const ended = state === "declined";
  const received = things.some((thing) => thing.received > 0);
  return {
    state: ended && received ? ("closed" as const) : state,
    deducts: !isCancelled && (!ended || received),
  };
}
