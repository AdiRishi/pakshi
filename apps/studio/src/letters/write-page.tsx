import {
  Button,
  Dialog,
  Form,
  Notice,
  PageTabs,
  TextField,
  toast,
  useForm,
  useFormat,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Eye, Trash2 } from "lucide-react";
import { useState } from "react";

import { usePreviewRoom } from "../components/use-width.ts";
import { useWords } from "../i18n/words.ts";
import { useMe } from "../shell/me.ts";
import { usePageNames } from "../shell/menu.tsx";
import { Page } from "../shell/page.tsx";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import {
  isWritten,
  letters,
  newPart,
  nothingWritten,
  readersQuery,
  refreshLetters,
  subjectOf,
  writtenIn,
} from "./data.ts";
import { LetterMark } from "./list-page.tsx";
import { NotReady } from "./not-ready.tsx";
import { PartsField } from "./parts-field.tsx";
import type { Letter, LetterPart, LetterText, LetterTexts } from "./pretended.ts";
import { LetterPreview } from "./preview.tsx";
import { SendDialog } from "./send-dialog.tsx";
import { useLetterDraft } from "./use-letter-draft.ts";
import { words } from "./words.ts";

const route = getRouteApi("/studio/letters/$id");

type Missing = (typeof words)["en"]["missing"];

function wrongIn(part: LetterPart, says: Missing): readonly (readonly [string, string])[] {
  if (part.kind === "heading" || part.kind === "text")
    return part.text.trim() ? [] : [["text", says[part.kind]]];
  if (part.kind === "button")
    return [
      ...(part.label.trim() ? [] : [["label", says.label] as const]),
      ...(part.link ? [] : [["link", says.link] as const]),
    ];
  return [
    ...(part.picture ? [] : [["picture", says.picture] as const]),
    ...(part.alt.trim() ? [] : [["alt", says.alt] as const]),
  ];
}

/** What is wrong in one language, by the place in the form. */
const mistakesIn = (language: string, { subject, parts }: LetterText, says: Missing) => [
  ...(subject.trim() ? [] : [[`${language}.subject`, says.subject] as const]),
  ...(parts.length ? [] : [[`${language}.parts`, says.parts] as const]),
  ...parts.flatMap((part) =>
    wrongIn(part, says).map(([field, why]) => [`${language}.${part.id}.${field}`, why] as const),
  ),
];

export function WriteLetter({ id, letter }: { id: string; letter: Letter | null }) {
  const text = useWords(words);
  const names = usePageNames();
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const me = useMe();
  const client = useQueryClient();
  const navigate = useNavigate();
  const hasRoom = usePreviewRoom();
  const { language: asked } = route.useSearch();
  const language = languages.find((one) => one === asked) ?? languages[0];
  const [isSending, setIsSending] = useState(false);
  const [isLooking, setIsLooking] = useState(false);
  const [saved] = useState<LetterTexts>(() =>
    Object.fromEntries(
      languages.map((one) => [
        one,
        letter?.texts[one] ??
          (letter === null && one === languages[0]
            ? { subject: "", parts: [newPart("text")] }
            : nothingWritten),
      ]),
    ),
  );

  const form = useForm<LetterTexts>({
    saved,
    check: (texts) => {
      const written = writtenIn(texts, languages);
      return Object.fromEntries(
        (written.length ? written : [language]).flatMap((one) =>
          mistakesIn(one, texts[one] ?? nothingWritten, text.missing),
        ),
      );
    },
    save: async () => {},
  });
  const { values: texts } = form;
  const draft = useLetterDraft(id, texts, letter === null);
  const shown = texts[language] ?? nothingWritten;
  const change = (next: Partial<LetterText>) => form.change(language, { ...shown, ...next });
  const show = (next: string) =>
    navigate({
      to: "/letters/$id",
      params: { id },
      search: (before) => ({ ...before, language: next }),
      replace: true,
      ignoreBlocker: true,
    });
  const written = writtenIn(texts, languages);
  const [begun] = written.filter((one) => one !== language);
  const subject = subjectOf(texts, languages);

  const sendToMyself = async () => {
    await letters.call("letters.send_to_myself", { language, text: shown });
    toast.success(text.isTried(me.email));
  };
  const preview = <LetterPreview language={language} text={shown} isBeside={hasRoom} />;
  return (
    <Page
      title={subject ?? text.add}
      back={{ label: names.letters, link: <Link to="/letters" /> }}
      state={letter && <LetterMark letter={letter} />}
      facts={
        <output>{draft.isSaving ? text.saving : letter && draft.isKept ? text.kept : null}</output>
      }
      actions={
        hasRoom
          ? []
          : [{ label: text.see, icon: <Eye aria-hidden />, onAction: () => setIsLooking(true) }]
      }
      more={
        letter
          ? [
              [
                {
                  label: text.delete,
                  icon: <Trash2 aria-hidden />,
                  onAction: async () => {
                    await letters.call("letters.delete", { id });
                    toast.success(text.isDeleted);
                    await navigate({ to: "/letters", ignoreBlocker: true });
                    await refreshLetters(client);
                  },
                  asks: {
                    kind: "delete",
                    question: text.deleteTitle(subject ?? text.withoutSubject),
                    consequence: text.deleteWhy,
                    confirm: text.delete,
                  },
                },
              ],
            ]
          : []
      }
      saving={{
        submit: text.send,
        needsPerson: { kind: "send", consequence: text.keptWhy },
        kept: { also: { label: text.sendToMyself, onAction: sendToMyself } },
      }}
      tabs={
        languages.length > 1 && (
          <PageTabs
            label={text.languages}
            links={languages.map((one) => ({
              label: languageName(one),
              link: (
                <Link
                  to="/letters/$id"
                  params={{ id }}
                  search={(before) => ({ ...before, language: one })}
                  aria-current={one === language ? "page" : undefined}
                  ignoreBlocker
                  replace
                />
              ),
            }))}
          />
        )
      }
      preview={hasRoom ? preview : null}
    >
      <div className="grid gap-5">
        <NotReady />
        {draft.isError && (
          <Notice tone="bad" title={text.notKept}>
            {text.notKeptWhy}
          </Notice>
        )}
        {!isWritten(shown) && begun !== undefined && (
          <NotInLanguage
            language={language}
            from={begun}
            onBegin={() => change(texts[begun] ?? nothingWritten)}
          />
        )}
        <Form
          key={language}
          form={{
            ...form,
            // The button is there from the beginning, because everything is kept already.
            hasChanges: true,
            check: () => {
              if (form.check()) return true;
              const wrong = written.find(
                (one) => mistakesIn(one, texts[one] ?? nothingWritten, text.missing).length > 0,
              );
              if (wrong !== undefined && wrong !== language) show(wrong).catch(reportError);
              return false;
            },
            send: async () => {
              if (!draft.isKept) await draft.keep();
              setIsSending(true);
              // The question says how it went.
              return false;
            },
          }}
        >
          <TextField
            label={text.subject}
            hint={text.subjectHint}
            lang={language}
            maxLength={200}
            value={shown.subject}
            error={form.mistakeAt(`${language}.subject`)}
            onChange={(next) => change({ subject: next })}
          />
          <PartsField
            language={language}
            value={shown.parts}
            error={form.mistakeAt(`${language}.parts`)}
            mistakeAt={(part, field) => form.mistakeAt(`${language}.${part}.${field}`)}
            onChange={(parts) => change({ parts })}
          />
        </Form>
      </div>
      <Dialog isOpen={isLooking} onOpenChange={setIsLooking} title={text.preview} isWide>
        {preview}
      </Dialog>
      {isSending && (
        <SendDialog
          id={id}
          subject={subject ?? ""}
          written={written}
          onClose={() => setIsSending(false)}
        />
      )}
    </Page>
  );
}

interface NotInLanguageProps {
  language: string;
  /** One that the letter is in. */
  from: string;
  onBegin: () => void;
}

/** Nobody has to write in every language. It says who reads this one. */
function NotInLanguage({ language, from, onBegin }: NotInLanguageProps) {
  const text = useWords(words);
  const languageName = useSiteLanguageName();
  const { number } = useFormat();
  const { data } = useQuery(readersQuery);
  const count = data?.languages[language] ?? 0;
  return (
    <Notice title={text.notIn(languageName(language))}>
      <p>{text.notInWhy(text.people(count, number(count)), languageName(language))}</p>
      <div className="mt-2">
        <Button label={text.beginWith(languageName(from))} onAction={onBegin} />
      </div>
    </Notice>
  );
}
