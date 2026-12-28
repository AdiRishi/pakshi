import { useQueryClient } from "@tanstack/react-query";

import { api, type Call, type Question } from "../../api.ts";
import { refreshShopAndMoney } from "../../money/data.ts";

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
      // The page draws what is new a moment after that.
      setTimeout(() => ours.delete(input.id), 1000);
    }
  };
}
