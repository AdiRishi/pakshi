import { Button, Dialog, toast } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { useExplain } from "../errors.ts";
import type { Collection } from "../shell/site.ts";
import { prepareCopy } from "./copy.ts";
import { refreshLists } from "./data.ts";
import type { Draft } from "./draft.ts";
import { useEditorWords } from "./use-list-words.ts";

type Copy = Awaited<ReturnType<typeof prepareCopy>>;
type Recovery =
  | { kind: "failed"; attempt: Copy; error: Error }
  | { kind: "changed"; attempt: Copy };

export function useDuplicate(collection: Collection, id: string, draft: Draft) {
  const text = useEditorWords(collection.name);
  const explain = useExplain();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [pending, setPending] = useState<Recovery>();
  const [saving, setSaving] = useState<Copy>();
  const active = saving ?? pending?.attempt;

  useBlocker({
    disabled: !active,
    shouldBlockFn: ({ next }) =>
      next.fullPath !== "/content/$collection/$id" || next.params.id !== active?.copy.id,
  });

  function stop() {
    setPending(undefined);
    refreshLists(client).catch(reportError);
  }

  async function open({ copy }: Copy) {
    await navigate({ to: "/content/$collection/$id", params: copy });
    stop();
  }

  async function duplicate() {
    if (!pending && !(await draft.save({ isForced: true }))) return;
    const attempt = pending?.attempt ?? (await prepareCopy(collection, id));
    setSaving(attempt);
    try {
      const result = await attempt.save(Boolean(pending));
      if (result === "changed") {
        setPending({ kind: "changed", attempt });
        return;
      }
      if (result === "saved") toast.success(text.isDuplicate);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      setPending({ kind: "failed", attempt, error });
      return;
    } finally {
      setSaving(undefined);
    }
    await open(attempt);
  }

  const recovery = pending && (
    <Dialog
      isOpen
      canClose={false}
      onOpenChange={() => {}}
      title={pending.kind === "changed" ? text.copyChanged : text.copyInterrupted}
      description={pending.kind === "changed" ? text.copyChangedWhy : text.copyRetry}
    >
      {pending.kind === "failed" && <p role="alert">{explain(pending.error)}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          label={pending.kind === "changed" ? text.stayHere : text.stopCopy}
          onAction={stop}
          isDisabled={Boolean(saving)}
        />
        {pending.kind === "changed" ? (
          <Button variant="solid" label={text.openCopy} onAction={() => open(pending.attempt)} />
        ) : (
          <Button variant="solid" label={text.retry} onAction={duplicate} />
        )}
      </div>
    </Dialog>
  );

  return { duplicate, recovery };
}
