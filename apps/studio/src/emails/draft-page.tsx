import { StaffRefusal } from "@repo/staff-client";
import { Loaded, Mark, Notice, SelectField, TextField, toast } from "@repo/ui";
import { hashKey, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Trash2 } from "lucide-react";
import { useState } from "react";

import { api, ask, type Answer, type Question } from "../api.ts";
import { LeaveGuard } from "../components/leave-guard.tsx";
import { useWords } from "../i18n/words.ts";
import { useWhileHere } from "../lists/use-while-here.ts";
import { useMe } from "../shell/me.ts";
import { Page } from "../shell/page.tsx";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import { useDraftDelivery } from "./draft-audience.tsx";
import { DraftBlocks, newBlock, type Block } from "./draft-blocks.tsx";
import { DraftPreview, draftProblem } from "./draft-preview.tsx";
import { EmailLayout, type Side } from "./layout.tsx";
import { words } from "./words.ts";

const route = getRouteApi("/studio/emails/drafts/$id");
type Document = Question<"email.preview_draft">;
type Revision = Answer<"email.save_draft">;
type Saved = Question<"email.save_draft">;
interface Writing {
  language: string;
  subject: string;
  blocks: readonly Block[];
}

function writing({ language, subject, parts }: Document): Writing {
  return { language, subject, blocks: parts.map(newBlock) };
}

function opened({ id, revision, document }: Answer<"email.open_draft">): Saved {
  return { expected: { id, revision }, document };
}

export function DraftPage() {
  const { id } = route.useParams();
  const { languages } = useSite();
  const text = useWords(words);
  const query = useQuery({
    ...ask("email.open_draft", { id }),
    enabled: id !== "new",
    staleTime: Infinity,
    gcTime: 0,
  });
  if (id === "new")
    return (
      <Editor
        key={id}
        initial={{ expected: null, document: { language: languages[0], subject: "", parts: [] } }}
      />
    );
  if (query.data) return <Editor key={id} initial={opened(query.data)} />;
  return (
    <Page title={text.draft} back={{ label: text.drafts, link: <Link to="/emails/drafts" /> }}>
      <Loaded from={query}>{() => null}</Loaded>
    </Page>
  );
}

function Editor({ initial }: { initial: Saved }) {
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const { isLooking } = useMe();
  const navigate = route.useNavigate();
  const whileHere = useWhileHere();
  const client = useQueryClient();
  const text = useWords(words);
  const [side, setSide] = useState<Side>("edit");
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(() => writing(initial.document));
  const { language, subject, blocks } = draft;
  const [writingDraft, setWritingDraft] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [uncertain, setUncertain] = useState<"checkDrafts" | "checkDiscard" | "checkHistory">();
  const [problem, setProblem] = useState<StaffRefusal>();
  const { expected } = saved;
  const delivery = useDraftDelivery(expected?.revision);
  const busy = writingDraft || delivery.waiting;
  const document = { language, subject, parts: blocks.map(({ part }) => part) };
  const dirty = hashKey([document]) !== hashKey([saved.document]);
  const missing = document.parts.some((part) => "picture" in part && part.picture === null);
  const maySave = !isLooking && !busy && !missing;
  const maySend = !isLooking && !busy && !dirty && !conflict;

  function change(values: Partial<Writing>) {
    setProblem(undefined);
    setDraft({ ...draft, ...values });
  }

  async function write(warning: NonNullable<typeof uncertain>, send: () => Promise<void>) {
    setWritingDraft(true);
    setProblem(undefined);
    try {
      await send();
      setUncertain(undefined);
    } catch (error) {
      if (!(error instanceof StaffRefusal)) setUncertain(warning);
      else if (error.code === "condition") setConflict(true);
      else setProblem(error);
    } finally {
      setWritingDraft(false);
    }
  }

  const save = (revision: Revision | null) =>
    write("checkDrafts", async () => {
      const next = await api.call("email.save_draft", { expected: revision, document });
      setSaved({ expected: next, document });
      setConflict(false);
      toast.success(text.saved);
      if (!revision)
        whileHere(() =>
          navigate({
            to: "/emails/drafts/$id",
            params: { id: next.id },
            replace: true,
            ignoreBlocker: true,
          }),
        );
    });

  const discard = (revision: Revision) =>
    write("checkDiscard", async () => {
      await api.call("email.discard_draft", revision);
      toast.success(text.discarded);
      whileHere(() => navigate({ to: "/emails/drafts", replace: true, ignoreBlocker: true }));
    });

  async function reload(id: string) {
    setWritingDraft(true);
    try {
      const next = opened(await api.call("email.open_draft", { id }));
      setSaved(next);
      setDraft(writing(next.document));
      setConflict(false);
      setProblem(undefined);
      setUncertain(undefined);
    } finally {
      setWritingDraft(false);
    }
  }

  const test = (revision: Revision, message: string) =>
    write("checkHistory", async () => {
      await api.call("email.test_draft", revision);
      toast.success(message);
      await client.invalidateQueries({ queryKey: ["email.history"] });
    });

  return (
    <Page
      title={expected ? text.draft : text.compose}
      back={{ label: text.drafts, link: <Link to="/emails/drafts" /> }}
      state={dirty && <Mark tone="waiting">{text.unsaved}</Mark>}
      mainAction={{
        label: text.saveDraft,
        isDisabled: !maySave || conflict || !dirty,
        onAction: () => save(expected),
      }}
      actions={
        expected && !isLooking
          ? [
              {
                label: text.discard,
                icon: <Trash2 aria-hidden />,
                isDisabled: busy || conflict,
                asks: {
                  kind: "delete",
                  question: text.discardQuestion,
                  consequence: text.discardWhy,
                  confirm: text.discard,
                },
                onAction: () => discard(expected),
              },
            ]
          : []
      }
    >
      <LeaveGuard
        warns={dirty || delivery.waiting}
        isUnsaved={() => dirty || delivery.waiting}
        warning={delivery.leave}
      />
      {delivery.notice}
      {uncertain && (
        <Notice
          tone="waiting"
          actions={[
            uncertain === "checkHistory"
              ? {
                  label: text.history,
                  link: <Link to="/emails/history" target="_blank" rel="noopener" />,
                }
              : {
                  label: text.drafts,
                  link: <Link to="/emails/drafts" target="_blank" rel="noopener" />,
                },
          ]}
        >
          {text[uncertain]}
        </Notice>
      )}
      {problem && <Notice tone="bad">{draftProblem(problem, text.blockProblem)}</Notice>}
      {conflict && expected && (
        <Notice
          tone="waiting"
          actions={[
            { label: text.copy, isDisabled: !maySave, onAction: () => save(null) },
            {
              label: text.reload,
              isDisabled: busy,
              onAction: () => reload(expected.id),
              asks: dirty
                ? {
                    kind: "delete",
                    question: text.reloadQuestion,
                    consequence: text.reloadWhy,
                    confirm: text.reload,
                  }
                : undefined,
            },
          ]}
        >
          {text.conflict}
        </Notice>
      )}
      <EmailLayout
        side={side}
        onSide={setSide}
        preview={
          <DraftPreview
            document={document}
            unavailable={missing}
            saved={expected}
            audience={maySend ? delivery.actions : undefined}
            unsaved={!expected || dirty}
            onTest={expected && maySend ? (message) => test(expected, message) : undefined}
          />
        }
      >
        <div className="grid gap-4" inert={busy}>
          {(languages.length > 1 || !languages.includes(language)) && (
            <SelectField
              label={text.language}
              choices={languages.map((value) => ({ value, label: languageName(value) }))}
              value={language}
              onChange={(value) => {
                if (value) change({ language: value });
              }}
            />
          )}
          <TextField
            label={text.places.subject}
            lang={language}
            value={subject}
            onChange={(subject) => change({ subject })}
          />
          <DraftBlocks
            language={language}
            blocks={blocks}
            onChange={(blocks) => change({ blocks })}
          />
        </div>
      </EmailLayout>
    </Page>
  );
}
