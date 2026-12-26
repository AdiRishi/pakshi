import { StaffRefusal } from "@repo/staff-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api, type Call, type Question } from "../api.ts";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { refreshShopAndMoney } from "../money/data.ts";

export const isAboutText = (error: Error | null) =>
  error instanceof StaffRefusal && error.code === "invalid";

type Verb = "save" | "delete" | "mark" | "step" | "correct" | "change" | "take" | "cancel";

type Step = Exclude<
  Extract<Call, `orders.${string}`>,
  `orders.${"list" | "waiting" | "get" | "slips" | "price_of"}`
>;

/**
 * Changes something in the shop. If a colleague was faster, the page turns to something else. So for
 * a button with `isOnPage` a toast says why nothing happened, because the button may be gone. What is
 * wrong with a text that somebody typed belongs to its field.
 */
export function useShopCall<Name extends Extract<Call, `shop.${Verb}_${string}`> | Step>(
  call: Name,
  onDone: () => void,
  { isOnPage = false } = {},
) {
  const client = useQueryClient();
  const explain = useExplain();
  return useMutation({
    mutationFn: (input: Question<Name>) => api.call(call, input),
    onSuccess: async () => {
      onDone();
      await refreshShopAndMoney(client);
    },
    onError: async (error) => {
      if (isOnPage && !isAboutText(error)) toasts.add({ type: "error", title: explain(error) });
      await refreshShopAndMoney(client);
    },
  });
}
