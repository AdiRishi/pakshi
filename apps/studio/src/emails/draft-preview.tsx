import { StaffRefusal } from "@repo/staff-client";
import { Button, Failed, Notice } from "@repo/ui";
import { hashKey, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Send } from "lucide-react";
import { useState } from "react";

import { api, type Answer, type Question } from "../api.ts";
import { usePreviewRoom } from "../components/use-width.ts";
import { useWords } from "../i18n/words.ts";
import { useMe } from "../shell/me.ts";
import { emailStandingQuery } from "./data.ts";
import { type AudienceActions, DraftAudience } from "./draft-audience.tsx";
import { PreviewModes, Received, useSettled, type Look } from "./preview.tsx";
import { words } from "./words.ts";

export function draftProblem(
  error: StaffRefusal,
  describe: (number: number, message: string) => string,
) {
  const field = error.problems[0]?.path ?? error.fields[0];
  const match = field?.match(/^parts\.(\d+)/u);
  return match ? describe(Number(match[1]) + 1, error.message) : error.message;
}

interface DraftPreviewProps {
  document: Question<"email.preview_draft">;
  unavailable: boolean;
  saved: Answer<"email.save_draft"> | null;
  audience: AudienceActions;
  unsaved: boolean;
  onTest: ((message: string) => Promise<void>) | undefined;
}

export function DraftPreview({
  document,
  unavailable,
  saved,
  audience,
  unsaved,
  onTest,
}: DraftPreviewProps) {
  const text = useWords(words);
  const { email, isLooking } = useMe();
  const [look, setLook] = useState<Look>(usePreviewRoom() ? "wide" : "narrow");
  const { data: standing } = useQuery(emailStandingQuery);
  const captured = standing?.state === "pretend";
  const settled = useSettled(document);
  const ready = document.subject.trim() !== "" && document.parts.length > 0;
  const current = hashKey([settled]) === hashKey([document]);
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["email.preview_draft", settled, saved?.revision],
    queryFn: () => api.call("email.preview_draft", settled),
    enabled: ready && current && !unavailable,
    gcTime: 0,
    staleTime: 0,
  });
  const show = ready && current && !unavailable && !isFetching;
  return (
    <section aria-label={text.preview} className="ui-panel grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base">{text.preview}</h2>
        <PreviewModes look={look} onChange={setLook} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          label={text.sendTest}
          icon={<Send aria-hidden />}
          isDisabled={!show || !data || !!error || !onTest || !standing?.from}
          onAction={() => onTest?.(captured ? text.queuedCapture : text.queuedTest(email))}
        />
        <span className="text-muted-foreground wrap-anywhere">
          {standing &&
            (standing.from === null ? text.noSender : captured ? text.toInbox : text.to(email))}
        </span>
        <Button label={text.history} variant="quiet" link={<Link to="/emails/history" />} />
      </div>
      {unavailable ? (
        <Notice tone="waiting">{text.unavailablePicture}</Notice>
      ) : !show ? (
        <p className="text-muted-foreground">{ready ? text.preparing : text.writeFirst}</p>
      ) : error instanceof StaffRefusal ? (
        <Notice tone="waiting">{draftProblem(error, text.blockProblem)}</Notice>
      ) : error ? (
        <Failed
          error={error}
          onRetry={async () => {
            await refetch();
          }}
        />
      ) : (
        data && (
          <>
            {unsaved && !isLooking && <p className="text-muted-foreground">{text.saveFirst}</p>}
            {saved && audience && standing?.from && (
              <DraftAudience
                saved={saved}
                subject={data.subject}
                captured={captured}
                actions={audience}
              />
            )}
            <Received
              preview={data}
              from={standing?.from ?? null}
              look={look}
              language={document.language}
            />
          </>
        )
      )}
    </section>
  );
}
