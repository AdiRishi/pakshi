import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api, type Question } from "../../api.ts";
import { refreshShop } from "../data.ts";

type Step =
  | "shop.mark_sent"
  | "shop.mark_ready"
  | "shop.mark_collected"
  | "shop.mark_not_sent"
  | "shop.correct_sent"
  | "shop.change_buyer"
  | "shop.take_back"
  | "shop.take_back_and_refund"
  | "shop.cancel_order";

/** Something that happens to an order. A refusal mostly means that a colleague was faster. */
export function useStep<Name extends Step>(call: Name, onDone: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Question<Name>) => api.call(call, input),
    onSuccess: async () => {
      onDone();
      await refreshShop(client);
    },
    onError: () => refreshShop(client),
  });
}
