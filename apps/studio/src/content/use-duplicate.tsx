import { Button, Dialog, toast } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { useExplain } from "../errors.ts";
import { useRecorded } from "../mutations/use-recorded.ts";
import type { Collection } from "../shell/site.ts";
import { refreshLists } from "./data.ts";
import type { Draft } from "./draft.ts";
import { useEditorWords } from "./use-list-words.ts";

/** What somebody duplicates: the draft as it was saved when they pressed the button. */
interface Original {
  readonly id: string;
  readonly revision: string;
}

export function useDuplicate({ name: collection }: Collection, id: string, draft: Draft) {
  const text = useEditorWords(collection);
  const explain = useExplain();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { decision } = useRecorded<Original>(refreshLists);
  /** Why it isn't known whether the copy was made. */
  const [failure, setFailure] = useState<Error>();
  const [isCopying, setIsCopying] = useState(false);
  const made = useRef<string>(undefined);

  useBlocker({
    disabled: !isCopying && !failure,
    shouldBlockFn: ({ next }) =>
      next.fullPath !== "/content/$collection/$id" || next.params.id !== made.current,
  });

  function stop() {
    // A copy that was made stays in the list, and the next one is of what the draft says then.
    decision.giveUp();
    setFailure(undefined);
    refreshLists(client).catch(reportError);
  }

  /** What is still without an answer goes first, as it was. Another copy is another decision. */
  async function original(): Promise<Original | undefined> {
    const [before] = decision.unanswered;
    if (before) return before;
    if (!(await draft.save({ isForced: true }))) return undefined;
    const { state } = draft.read();
    return state ? { id, revision: state.revision } : undefined;
  }

  async function duplicate() {
    const from = await original();
    if (!from) return;
    setIsCopying(true);
    try {
      const outcome = await decision.send(
        "content.copy",
        (copy) => ({ collection, ...from, copy }),
        from,
      );
      if (outcome.status === "busy") return undefined;
      if (outcome.status === "unanswered") return setFailure(outcome.error);
      if (outcome.status === "refused" && outcome.isUnsure) return setFailure(outcome.refusal);
      setFailure(undefined);
      if (outcome.status !== "saved") throw outcome.refusal;
      made.current = outcome.value.id;
      toast.success(text.isDuplicate);
      await navigate({
        to: "/content/$collection/$id",
        params: { collection, id: outcome.value.id },
      });
      refreshLists(client).catch(reportError);
    } finally {
      setIsCopying(false);
    }
  }

  const recovery = failure && (
    <Dialog
      isOpen
      canClose={false}
      onOpenChange={() => {}}
      title={text.copyInterrupted}
      description={text.copyRetry}
    >
      <p role="alert">{explain(failure)}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button label={text.stopCopy} onAction={stop} isDisabled={isCopying} />
        <Button variant="solid" label={text.retry} onAction={duplicate} />
      </div>
    </Dialog>
  );

  return { duplicate, recovery };
}
