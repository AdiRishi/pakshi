import { useQueryClient } from "@tanstack/react-query";

import { api, meQuery } from "../api.ts";
import { useExplain } from "../errors.ts";
import { useWords } from "../i18n/words.ts";
import { words } from "./words.ts";

export function useSignOut() {
  const client = useQueryClient();
  const explain = useExplain();
  const { stillSignedIn } = useWords(words);
  return async () => {
    try {
      await api.call("staff.sign_out", {});
    } catch (cause) {
      const why = cause instanceof Error ? explain(cause) : "";
      throw new Error(stillSignedIn(why), { cause });
    }
    // The next person must find nothing of this one, not even in memory.
    client.clear();
    client.setQueryData(meQuery.queryKey, null);
    location.assign("/studio/");
  };
}
