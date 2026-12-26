import {
  ActionMenu,
  FormDialog,
  LongTextField,
  Notice,
  Section,
  Timeline,
  toast,
  useForm,
  type Action,
  type Happening,
} from "@repo/ui";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { NotebookPen, Trash2 } from "lucide-react";
import { useState } from "react";

import { api, ask, type Answer, type Question } from "../api.ts";
import { useExplain } from "../errors.ts";
import { useWords } from "../i18n/words.ts";
import { words } from "./words.ts";

export type About = Question<"notes.list">["about"];
type Note = Answer<"notes.list">[number];

/**
 * What the team wrote about something, for a list of what happened to it. Whoever sees the page may
 * read the notes and write one.
 */
export function useNotes(about: About) {
  const text = useWords(words);
  const [isWriting, setIsWriting] = useState(false);
  const query = useQuery(ask("notes.list", { about }));
  return {
    items: (query.data ?? []).map((note): Happening => ({
      id: note.id,
      at: note.at,
      title: text.wrote(note.by),
      detail: <Written note={note} about={about} />,
    })),
    /** Stands above the list. Without it, a page would look as if nobody had written anything. */
    failure: <DidNotLoad query={query} />,
    /** Writes one. */
    action: {
      label: text.write,
      icon: <NotebookPen aria-hidden />,
      onAction: () => setIsWriting(true),
    } satisfies Action,
    /** Stands anywhere on the page. */
    dialog: isWriting && <WriteNote about={about} onClose={() => setIsWriting(false)} />,
  };
}

/** Notes about something whose page has no other list of what happened. */
export function Notes({ about }: { about: About }) {
  const text = useWords(words);
  const { items, failure, action, dialog } = useNotes(about);
  return (
    <Section title={text.notes} action={action}>
      {failure}
      {items.length > 0 && <Timeline label={text.notes} items={items} />}
      {dialog}
    </Section>
  );
}

/**
 * The newest note, for the place where whoever does the next step looks first. The others are further
 * down, in the list of what happened.
 */
export function NewestNote({ about }: { about: About }) {
  const text = useWords(words);
  const query = useQuery(ask("notes.list", { about }));
  const [newest, ...others] = query.data ?? [];
  if (!newest) return <DidNotLoad query={query} />;
  return (
    <Notice title={text.wrote(newest.by)}>
      <p className="line-clamp-6 wrap-anywhere whitespace-pre-line">{newest.text}</p>
      {others.length > 0 && (
        <p className="text-muted-foreground mt-1">{text.more(others.length)}</p>
      )}
    </Notice>
  );
}

/** Says in a list that something has notes, which are on its page. */
export function NoteMark() {
  const text = useWords(words);
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <NotebookPen aria-hidden className="size-4 shrink-0" />
      {text.note}
    </span>
  );
}

function DidNotLoad({ query }: { query: UseQueryResult<readonly Note[]> }) {
  const text = useWords(words);
  const explain = useExplain();
  if (!query.error || query.data) return null;
  return (
    <Notice
      tone="bad"
      title={text.failed}
      actions={[
        {
          label: text.tryAgain,
          onAction: async () => {
            await query.refetch();
          },
        },
      ]}
    >
      {explain(query.error)}
    </Notice>
  );
}

function useReadAgain(about: About) {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: ask("notes.list", { about }).queryKey });
}

function Written({ note, about }: { note: Note; about: About }) {
  const text = useWords(words);
  const readAgain = useReadAgain(about);
  return (
    <span className="flex items-start justify-between gap-4">
      <span className="text-foreground min-w-0 wrap-anywhere whitespace-pre-line">{note.text}</span>
      {note.canDelete && (
        <span className="shrink-0">
          <ActionMenu
            label={text.about(note.by)}
            groups={[
              [
                {
                  label: text.delete,
                  icon: <Trash2 aria-hidden />,
                  onAction: async () => {
                    await api.call("notes.delete", { about, id: note.id });
                    toast.success(text.deleted);
                    await readAgain();
                  },
                  asks: {
                    kind: "delete",
                    question: text.deleteTitle,
                    consequence: text.deleteWhy,
                    confirm: text.delete,
                  },
                },
              ],
            ]}
          />
        </span>
      )}
    </span>
  );
}

function WriteNote({ about, onClose }: { about: About; onClose: () => void }) {
  const text = useWords(words);
  const readAgain = useReadAgain(about);
  const form = useForm({
    saved: { text: "" },
    required: ["text"],
    save: async (written) => {
      await api.call("notes.write", { about, text: written.text });
      await readAgain();
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.write}
      description={text.help}
      submit={text.save}
      done={text.saved}
    >
      <LongTextField label={text.note} maxLength={5000} {...form.field("text")} />
    </FormDialog>
  );
}
