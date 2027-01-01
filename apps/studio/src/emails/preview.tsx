import { StaffRefusal } from "@repo/staff-client";
import {
  Button,
  Failed,
  Loading,
  Mark,
  Notice,
  Segments,
  SelectField,
  toast,
  useFormat,
  useUi,
  useWidth,
} from "@repo/ui";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { api, ask, type Answer } from "../api.ts";
import { usePreviewRoom } from "../components/use-width.ts";
import { useWords } from "../i18n/words.ts";
import { useMe } from "../shell/me.ts";
import { emailStandingQuery, testsQuery, type OpenedEmail } from "./data.ts";
import { toneOf } from "./outcome.ts";
import { draftOf, type Sentences } from "./sentences.ts";
import { words } from "./words.ts";

/** What it was before somebody began to type, until they stop. Another language counts at once. */
export function useSettled<Draft extends { language: string }>(draft: Draft) {
  const [settled, setSettled] = useState(draft);
  const settle = useEffectEvent(() => setSettled(draft));
  const all = JSON.stringify(draft);
  useEffect(() => {
    const timer = setTimeout(() => settle(), 400);
    return () => clearTimeout(timer);
  }, [all]);
  return settled.language === draft.language ? settled : draft;
}

const looks = ["wide", "narrow", "text"] as const;
export type Look = (typeof looks)[number];

export function PreviewModes({ look, onChange }: { look: Look; onChange: (value: Look) => void }) {
  const text = useWords(words);
  return (
    <Segments
      label={text.showAs}
      choices={looks.map((value) => ({ value, label: text.looks[value] }))}
      value={look}
      onChange={onChange}
    />
  );
}

/** What really happened last. It can be looked at, and never goes into a test. */
const latest = "latest";

interface EmailPreviewProps {
  email: OpenedEmail;
  language: string;
  /** Also those that nobody has published yet. */
  sentences: Sentences;
}

/** The email as its reader gets it, and a way to get it oneself before anybody else does. */
export function EmailPreview({ email, language, sentences }: EmailPreviewProps) {
  const text = useWords(words);
  const { explain } = useUi();
  const [example, setExample] = useState("sample");
  const [look, setLook] = useState<Look>(usePreviewRoom() ? "wide" : "narrow");
  const { data: standing } = useQuery(emailStandingQuery);
  const { data, error, refetch } = useQuery({
    ...ask("email.preview", { ...useSettled(draftOf(email, language, sentences)), example }),
    placeholderData: keepPreviousData,
  });
  // Half of a value, such as "{Numb", is refused until somebody has typed the rest.
  const [shown, setShown] = useState(data);
  if (data && data !== shown) setShown(data);
  const { examples } = email;
  return (
    <section aria-label={text.preview} className="ui-panel grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {examples.length > 1 ? (
          <SelectField
            label={text.example}
            isLabelHidden
            choices={examples.map(({ id, label }) => ({ value: id, label }))}
            value={example}
            onChange={(next) => setExample(next ?? "sample")}
          />
        ) : (
          <h2 className="text-base">{text.preview}</h2>
        )}
        <PreviewModes look={look} onChange={setLook} />
      </div>
      <p className="text-muted-foreground">{data?.isReal ? text.real : text.madeUp}</p>
      <SendTest
        email={email}
        language={language}
        sentences={sentences}
        example={example}
        isPretend={standing?.state === "pretend"}
      />
      {error instanceof StaffRefusal ? (
        <Notice tone="waiting">{example === latest ? text.noReal : explain(error)}</Notice>
      ) : (
        error && (
          <Failed
            error={error}
            onRetry={async () => {
              await refetch();
            }}
          />
        )
      )}
      {shown ? (
        <Received preview={shown} from={standing?.from ?? null} look={look} language={language} />
      ) : (
        !error && <Loading />
      )}
    </section>
  );
}

interface SendTestProps extends EmailPreviewProps {
  example: string;
  isPretend: boolean;
}

function SendTest({ email, language, sentences, example, isPretend }: SendTestProps) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const { email: address, isLooking } = useMe();
  const client = useQueryClient();
  const { data } = useQuery(testsQuery(email.id));
  // Each language has words of its own, so a test in one says nothing about another.
  const last = data?.find((one) => one.language === language);
  if (example === latest) return <p className="text-muted-foreground">{text.noRealTest}</p>;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <Button
        label={text.sendTest}
        icon={<Send aria-hidden />}
        isDisabled={isLooking}
        onAction={async () => {
          await api.call("email.send_to_myself", {
            ...draftOf(email, language, sentences),
            example,
          });
          toast.success(isPretend ? text.isCaptured : text.isSent(address));
          await client.invalidateQueries({ queryKey: ["email.history"] });
        }}
      />
      <span className="text-muted-foreground wrap-anywhere">
        {isPretend ? text.toInbox : text.to(address)}
      </span>
      {last && (
        <span className="flex flex-wrap items-center gap-x-2">
          <Mark tone={toneOf(last)}>{text.outcomes[last.state]}</Mark>
          <span className="text-muted-foreground">{momentInside(last.updatedAt)}</span>
        </span>
      )}
    </div>
  );
}

interface ReceivedProps {
  preview: Answer<"email.preview_draft">;
  from: string | null;
  look: Look;
  language: string;
}

export function Received({ preview, from, look, language }: ReceivedProps) {
  const text = useWords(words);
  const { subject, html, text: plain } = preview;
  return (
    <div className="border-border rounded-ui bg-muted overflow-hidden border">
      <dl className="border-border bg-background grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 border-b px-4 py-3">
        {from !== null && (
          <>
            <dt className="text-muted-foreground">{text.sender}</dt>
            <dd className="wrap-anywhere">{from}</dd>
          </>
        )}
        <dt className="text-muted-foreground">{text.places.subject}</dt>
        <dd className="font-semibold wrap-anywhere" dir="auto" lang={language}>
          {subject}
        </dd>
      </dl>
      <div className="xl:max-h-[calc(100dvh-22rem)] xl:min-h-80 xl:overflow-y-auto">
        {look === "text" ? (
          <pre
            lang={language}
            dir="auto"
            className="bg-background p-4 font-mono wrap-anywhere whitespace-pre-wrap"
          >
            {plain}
          </pre>
        ) : (
          <Letter html={html} isNarrow={look === "narrow"} />
        )}
      </div>
    </div>
  );
}

/** As high as the email is, so that only the page around it scrolls, and smaller where there is less room. */
function Letter({ html, isNarrow }: { html: string; isNarrow: boolean }) {
  const text = useWords(words);
  const { ref, width: room } = useWidth();
  const [body, setBody] = useState<HTMLElement>();
  const [height, setHeight] = useState(480);
  useEffect(() => {
    if (!body) return undefined;
    const observer = new ResizeObserver(() => {
      if (body.offsetHeight) setHeight(body.offsetHeight);
    });
    observer.observe(body);
    return () => observer.disconnect();
  }, [body]);
  const width = isNarrow ? 360 : Math.max(640, room);
  const scale = Math.min(1, (room || width) / width);
  return (
    <div ref={ref}>
      <div
        className="mx-auto overflow-hidden"
        style={{ width: width * scale, height: height * scale }}
      >
        <iframe
          title={text.preview}
          // It runs no scripts and leads nowhere. This page only measures it.
          sandbox="allow-same-origin"
          srcDoc={html.replace("<head>", '<head><base target="_blank">')}
          onLoad={({ currentTarget }) => setBody(currentTarget.contentDocument?.body)}
          className="origin-top-left bg-white"
          style={{ width, height, scale: String(scale) }}
        />
      </div>
    </div>
  );
}
