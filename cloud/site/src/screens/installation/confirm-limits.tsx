import { FormDialog, toast, useForm } from "@repo/ui";
import type { Answer } from "pakshi";
import { useState, type ReactNode } from "react";

import { useWords } from "../../words";
import { refusedForm } from "../use-do";
import { searchWords } from "./search-words";

export function ConfirmLimits({
  title,
  consequence,
  apply,
  refresh,
  close,
  children,
}: {
  title: string;
  consequence: string;
  apply: () => Promise<Answer<{ kind: "applied" | "stale" }, "refused">>;
  refresh: () => Promise<void>;
  close: () => void;
  children: ReactNode;
}) {
  const text = useWords(searchWords);
  const [status, setStatus] = useState<"ready" | "retry" | "stale">("ready");
  const form = useForm({
    saved: {},
    save: async () => {
      const answer = await apply();
      if (!answer.ok) {
        if (answer.code !== "failed") {
          setStatus("stale");
          return refusedForm(answer);
        }
        setStatus("retry");
        return { problem: text.uncertain };
      }
      if (answer.value.kind === "stale") {
        setStatus("stale");
        return { problem: text.stale };
      }
      toast.success(text.applied);
      close();
      await refresh();
    },
  });
  return (
    <FormDialog
      isOpen
      isWide
      form={form}
      title={title}
      onOpenChange={close}
      submit={status === "stale" ? undefined : status === "retry" ? text.retry : text.apply}
      needsPerson={{ kind: "allow", consequence }}
    >
      {children}
    </FormDialog>
  );
}
