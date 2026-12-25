import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { api, type Call, type Question } from "../../api.ts";
import { toasts } from "../../components/toasts.tsx";
import { refreshShop } from "../data.ts";

/** Saves or deletes one of the prices, and says so. */
export function useSaving<Name extends Extract<Call, `shop.${"save" | "delete"}_${string}`>>(
  call: Name,
  onDone: () => void,
) {
  const { t } = useTranslation();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Question<Name>) => api.call(call, input),
    onSuccess: async () => {
      toasts.add({
        title: t(call.startsWith("shop.save_") ? "common.saved" : "common.deleted"),
      });
      onDone();
      await refreshShop(client);
    },
  });
}
