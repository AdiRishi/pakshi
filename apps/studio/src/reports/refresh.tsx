import { Notice, useUi, type Action } from "@repo/ui";
import { RefreshCw } from "lucide-react";

import { useWords } from "../i18n/words.ts";
import { words } from "./words.ts";

/** Such as "Asia/Kolkata", as people read it. */
export const zoneName = (timeZone: string) => timeZone.replaceAll("_", " ");

export function useRefresh(refetch: () => Promise<object> | Promise<void>): Action {
  const text = useWords(words);
  return {
    label: text.refresh,
    icon: <RefreshCw aria-hidden />,
    onAction: async () => {
      await refetch();
    },
  };
}

/** What is on the screen stays there when asking for it again fails, and says how old it is. */
export function NotRefreshed({ error, since }: { error: Error; since: string }) {
  const text = useWords(words);
  const { explain } = useUi();
  return (
    <Notice tone="bad" title={text.notRefreshed}>
      {explain(error)} {text.older(since)}
    </Notice>
  );
}
