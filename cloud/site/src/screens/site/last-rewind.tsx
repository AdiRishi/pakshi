import { day } from "@repo/definition/time";
import { type Action, useFormat, useNow } from "@repo/ui";
import { History } from "lucide-react";
import { useAction } from "pakshi/react";
import type { ComponentProps } from "react";

import { rewindSite } from "../../pages/site";
import { useWords } from "../../words";
import type { Row } from "../frame/rows";
import { orSay } from "../use-do";
import { useSite } from "./frame";
import { words } from "./words";

interface LastRewind {
  readonly row: ComponentProps<typeof Row>;
  /** After a day, only the page about the records has it. */
  readonly isRecent: boolean;
}

/** The last time that somebody took the records back: how it went, and the way to those from before. */
export function useLastRewind(): LastRewind | null {
  const { name, rewind, working, canChange } = useSite();
  const text = useWords(words);
  const now = useNow();
  const { momentInside } = useFormat();
  const { run } = useAction(rewindSite);
  if (!rewind) return null;
  const { to, doneAt, undo, problem } = rewind;
  const goal = momentInside(to.getTime());
  const icon = <History />;
  if (!doneAt)
    return working === null
      ? {
          row: {
            icon,
            title: text.rewindWaits,
            detail: text.rewindWaitsWhy(goal),
            state: { tone: "waiting", label: text.waits },
          },
          isRecent: true,
        }
      : null;
  const isRecent = doneAt.getTime() > now - day;
  if (problem !== null)
    return {
      row: {
        icon,
        title: text.rewindFailed,
        detail: `${text.rewindFailedWhy(goal)} ${problem}`,
        state: { tone: "bad", label: text.broken },
      },
      isRecent,
    };
  if (!undo) return null;
  const back: Action = {
    label: text.undoRewind,
    isDisabled: working !== null,
    onAction: async () => {
      await orSay(run)({ name, to: undo });
    },
    asks: {
      kind: "delete",
      question: text.undoRewindAsk,
      consequence: text.undoRewindWhy,
      confirm: text.undoRewind,
    },
  };
  return {
    row: {
      icon,
      title: text.rewound,
      detail: text.rewoundWhy(momentInside(doneAt.getTime()), goal),
      actions: canChange ? [back] : [],
    },
    isRecent,
  };
}
