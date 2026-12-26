import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api, type Call, type Question } from "../api.ts";
import { refreshShopAndMoney } from "../money/data.ts";

/** Changes something in the shop, and reads everything again, also if a colleague was faster. */
export function useShopCall<Name extends Extract<Call, `shop.${"save" | "delete"}_${string}`>>(
  call: Name,
  onDone: () => void,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Question<Name>) => api.call(call, input),
    onSuccess: onDone,
    onSettled: () => refreshShopAndMoney(client),
  });
}
