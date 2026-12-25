import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { api, meQuery } from "../api.ts";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";

export function useSignOut() {
  const { t } = useTranslation("start");
  const client = useQueryClient();
  const explain = useExplain();
  return useMutation({
    mutationFn: () => api.call("staff.sign_out", {}),
    onSuccess: () => {
      // The next person must find nothing of this one, not even in memory.
      client.clear();
      client.setQueryData(meQuery.queryKey, null);
      location.assign("/studio/");
    },
    onError: (error) =>
      toasts.add({ type: "error", title: t("shell.stillSignedIn"), description: explain(error) }),
  });
}
