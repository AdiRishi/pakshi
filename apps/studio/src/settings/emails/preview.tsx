import { StaffRefusal } from "@repo/staff-client";
import { Failed, Loading, Notice, useUi } from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { useEffect, useEffectEvent, useState } from "react";

import { ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import type { OpenedEmail } from "./data.ts";
import { draftOf, type Sentences } from "./sentences.ts";
import { words } from "./words.ts";

/** What they were before somebody began to type, until they stop. */
function useSettled(sentences: Sentences) {
  const [settled, setSettled] = useState(sentences);
  const settle = useEffectEvent(() => setSettled(sentences));
  const all = JSON.stringify(sentences);
  useEffect(() => {
    const timer = setTimeout(() => settle(), 400);
    return () => clearTimeout(timer);
  }, [all]);
  return settled;
}

interface EmailPreviewProps {
  email: OpenedEmail;
  language: string;
  /** Also those that nobody has saved yet. */
  sentences: Sentences;
  isBeside: boolean;
}

/** The email as its reader gets it. */
export function EmailPreview({ email, language, sentences, isBeside }: EmailPreviewProps) {
  const text = useWords(words);
  const { explain } = useUi();
  const { data, error, refetch } = useQuery({
    ...ask("email.preview", draftOf(email, language, useSettled(sentences))),
    placeholderData: keepPreviousData,
  });
  // Half of a value, such as "{Numb", is refused until somebody has typed the rest.
  if (error instanceof StaffRefusal) return <Notice tone="waiting">{explain(error)}</Notice>;
  if (error)
    return (
      <Failed
        error={error}
        onRetry={async () => {
          await refetch();
        }}
      />
    );
  if (!data) return <Loading />;
  return (
    <section aria-label={text.preview} className="grid gap-2">
      <p className="text-muted-foreground">{data.isReal ? text.real : text.madeUp}</p>
      <p className="wrap-anywhere">
        <span className="text-muted-foreground">{text.subjectIs}</span> {data.subject}
      </p>
      <iframe
        title={text.preview}
        // No scripts and no way out of it. A link in it opens nothing.
        sandbox=""
        srcDoc={data.html.replace("<head>", '<head><base target="_blank">')}
        className={clsx(
          "border-border rounded-ui w-full border bg-white",
          isBeside ? "h-[calc(100dvh-6.5rem)]" : "h-144",
        )}
      />
    </section>
  );
}
