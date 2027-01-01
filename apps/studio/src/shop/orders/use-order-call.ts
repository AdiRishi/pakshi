import type { Outcome } from "@repo/staff-client";
import { useQueryClient } from "@tanstack/react-query";

import { api, type Call, type Question } from "../../api.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { useRecorded } from "../../mutations/use-recorded.ts";

type OrderCall = Extract<Call, `orders.${string}`>;
type Step = {
  [Name in OrderCall]: Question<Name> extends { readonly id: string } ? Name : never;
}[OrderCall];

const ours = new Set<string>();
/** Whether this tab is changing an order now, and no colleague. */
export const isOurs = (id: string) => ours.has(id);

/**
 * Gives a function that does something to an order and reads everything again. It does so after a refusal
 * too, because a colleague was faster then and the page shows an old state.
 */
export function useOrderCall() {
  const client = useQueryClient();
  return async <Name extends Step>(call: Name, input: Question<Name>) => {
    ours.add(input.id);
    try {
      return await api.call(call, input);
    } finally {
      await refreshShopAndMoney(client);
      letGo(input.id);
    }
  };
}
/** The page draws what is new a moment after it has read that. */
const letGo = (id: string) => setTimeout(() => ours.delete(id), 1000);

/**
 * A decision about an order that the Runtime records. Without an answer, nothing is read again, because
 * the page would then go on from a change that staff haven't heard of, and leave them no way to ask.
 * `onUnanswered` hears whether that is so.
 */
export function useOrderDecision(
  id: string,
  onUnanswered: (isUnanswered: boolean) => void = () => {},
) {
  const client = useQueryClient();
  const { decision, settled } = useRecorded();
  return {
    /** An earlier try has no answer yet. */
    isUnanswered: () => decision.unanswered.length > 0,
    settled,
    run: async <Value>(send: (one: typeof decision) => Promise<Outcome<Value, void>>) => {
      ours.add(id);
      const outcome = await send(decision);
      const isUnanswered = decision.unanswered.length > 0;
      onUnanswered(isUnanswered);
      if (!isUnanswered) await refreshShopAndMoney(client);
      letGo(id);
      return outcome;
    },
  };
}
export type OrderDecision = ReturnType<typeof useOrderDecision>;
