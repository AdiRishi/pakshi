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

interface RewindLine {
  readonly key: "waiting" | "failed" | "done";
  readonly row: ComponentProps<typeof Row>;
  /** After a day, only the page about the records has it. */
  readonly isRecent: boolean;
}

/**
 * The last time that somebody took the records back: how it went, and the way to those from before. That
 * can be of an earlier time, if the last one ended before it began.
 */
export function useLastRewind(): readonly RewindLine[] {
  const { name, rewind, working, canChange } = useSite();
  const text = useWords(words);
  const now = useNow();
  const { momentInside } = useFormat();
  const { run } = useAction(rewindSite);
  if (!rewind) return [];
  const { to, doneAt, undo, problem, earlier } = rewind;
  const inside = (time: Date) => momentInside(time.getTime());
  const isRecent = (done: Date) => done.getTime() > now - day;
  const icon = <History />;
  if (!doneAt)
    return working === null
      ? [
          {
            key: "waiting",
            row: {
              icon,
              title: text.rewindWaits,
              detail: text.rewindWaitsWhy(inside(to)),
              state: { tone: "waiting", label: text.waits },
            },
            isRecent: true,
          },
        ]
      : [];
  const lines: RewindLine[] = [];
  if (problem !== null)
    lines.push({
      key: "failed",
      row: {
        icon,
        title: text.rewindFailed,
        detail: `${text.rewindFailedWhy(inside(to))} ${problem}`,
        state: { tone: "bad", label: text.broken },
      },
      isRecent: isRecent(doneAt),
    });
  const back = undo ? { to, doneAt, undo } : earlier;
  if (!back) return lines;
  const action: Action = {
    label: text.undoRewind,
    isDisabled: working !== null,
    onAction: async () => {
      await orSay(run)({ name, to: back.undo });
    },
    asks: {
      kind: "delete",
      question: text.undoRewindAsk,
      consequence: text.undoRewindWhy,
      confirm: text.undoRewind,
    },
  };
  lines.push({
    key: "done",
    row: {
      icon,
      title: text.rewound,
      detail: text.rewoundWhy(inside(back.doneAt), inside(back.to)),
      actions: canChange ? [action] : [],
    },
    isRecent: isRecent(back.doneAt),
  });
  return lines;
}
