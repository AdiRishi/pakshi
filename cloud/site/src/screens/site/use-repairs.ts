import type { Action } from "@repo/ui";
import { useAction } from "pakshi/react";

import { bringInLine, keepLive } from "../../pages/installation";
import { useWords } from "../../words";
import { orSay, SaysNo } from "../use-do";
import { words } from "./words";

/** What an administrator can do when the record of a site and Cloudflare don't agree. */
export function useRepairs() {
  const text = useWords(words);
  const keeping = useAction(keepLive);
  const making = useAction(bringInLine);
  return (name: string) => ({
    keepLive: {
      label: text.keepLive,
      onAction: async () => {
        const answer = await keeping.run({ name });
        if (answer.ok) return;
        throw new SaysNo(answer.code === "runtime_differs" ? text.runtimeDiffers : answer.message);
      },
      asks: {
        kind: "publish",
        question: text.keepLiveAsk(name),
        consequence: text.keepLiveWhy,
        confirm: text.keepLive,
      },
    } satisfies Action,
    makeAgain: {
      label: text.makeAgain,
      onAction: async () => {
        await orSay(making.run)({ name });
      },
      asks: {
        kind: "publish",
        question: text.makeAgainAsk(name),
        consequence: text.makeAgainWhy,
        confirm: text.makeAgain,
      },
    } satisfies Action,
  });
}
