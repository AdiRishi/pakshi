import { dayOf } from "@repo/definition/values";
import { ChecksField, FormDialog, MomentField, Notice, useForm, useFormat } from "@repo/ui";
import { skipToken, useQuery } from "@tanstack/react-query";

import { api } from "../api.ts";
import { addDays, fromLocalInput, toLocalInput } from "../format/clock.ts";
import { useNow } from "../format/now.ts";
import { useClock, useSite, useSiteLanguageName } from "../shell/site.ts";
import type { EntryState } from "./draft.ts";
import type { Standing } from "./online.ts";
import { useEditorWords } from "./use-list-words.ts";
import type { Step } from "./use-publish.ts";

interface PublishDialogProps {
  kind: "publish" | "schedule" | "ask_review";
  title: string;
  state: EntryState | null;
  entry: { collection: string; id: string };
  /** Ticked before somebody chooses. */
  languages: readonly string[];
  /** Whether a question about languages makes sense. */
  asksLanguages: boolean;
  standingOf: (language: string) => Standing;
  /** The names of what visitors don't see yet, for an entry that is online. */
  changed: readonly string[];
  /** What is saved with it and isn't a part of the draft. */
  also?: string | undefined;
  /** The page says how it went. */
  onStep: (step: Step) => Promise<void>;
  onClose: () => void;
}

/** Asks once before something goes online, or before a colleague is asked: which languages, and when. */
export function PublishDialog({
  kind,
  title,
  state,
  entry,
  languages,
  asksLanguages,
  standingOf,
  changed,
  also,
  onStep,
  onClose,
}: PublishDialogProps) {
  const text = useEditorWords(entry.collection);
  const { momentInside } = useFormat();
  const { languages: all } = useSite();
  const languageName = useSiteLanguageName();
  const clock = useClock();
  const now = useNow();
  const isLater = kind === "schedule";
  const isAsking = kind === "ask_review";
  const planned = state?.scheduled;
  const timeOf = (when: string | null) => (when === null ? undefined : fromLocalInput(when, clock));
  const form = useForm<{ languages: readonly string[]; when: string | null }>({
    saved: {
      languages: isLater && planned ? planned.languages : languages,
      when: planned
        ? toLocalInput(planned.at, clock)
        : `${addDays(dayOf(now, clock.timeZone), 1)}T09:00`,
    },
    required: ["languages", ...(isLater ? (["when"] as const) : [])],
    check: ({ when }) => ({
      when: isLater && (timeOf(when) ?? Infinity) <= Date.now() ? text.whenPast : undefined,
    }),
    save: async ({ languages: chosen, when }) => {
      const at = timeOf(when);
      const step: Step =
        isLater && at !== undefined
          ? { kind: "schedule", languages: chosen, at }
          : { kind: isAsking ? "ask_review" : "publish", languages: chosen };
      await onStep(step);
      onClose();
    },
  });
  const at = timeOf(form.values.when);
  const chosen = form.values.languages;
  const { data: leftOut = [] } = useQuery({
    queryFn: state
      ? () =>
          api.call("content.left_out", { ...entry, languages: chosen, revision: state.revision })
      : skipToken,
    // The question can come before the last words are saved.
    queryKey: ["content.left_out", entry, chosen, state?.revision],
    enabled: state !== null && chosen.length > 0 && !isAsking,
  });
  const says = {
    publish: { title: text.publishTitle, why: text.publishWhy, submit: text.publish },
    schedule: {
      title: text.laterTitle,
      why: text.laterWhy,
      submit: at === undefined ? text.publish : text.publishAt(momentInside(at)),
    },
    ask_review: { title: text.askReviewTitle, why: text.askReviewWhy, submit: text.askReview },
  }[kind];
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={says.title(title)}
      submit={says.submit}
      needsPerson={{ kind: isAsking ? "send" : "publish", consequence: says.why }}
    >
      {changed.length > 0 && (
        <div>
          <p>{text.changedTitle}</p>
          <ul className="text-muted-foreground list-disc ps-5">
            {changed.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </div>
      )}
      {also !== undefined && <p>{also}</p>}
      {leftOut.length > 0 && (
        <Notice tone="waiting" title={text.leftOut}>
          <ul className="list-disc ps-5">
            {leftOut.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Notice>
      )}
      {isLater && <MomentField label={text.when} {...form.field("when")} />}
      {asksLanguages && (
        <ChecksField
          label={text.languages}
          choices={all.map((language) => ({
            value: language,
            label: text.standing[standingOf(language)](languageName(language)),
          }))}
          {...form.field("languages")}
        />
      )}
    </FormDialog>
  );
}
