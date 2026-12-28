import { dayOf } from "@repo/definition/values";
import { ChecksField, FormDialog, MomentField, Notice, useForm, useFormat } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";

import { api } from "../api.ts";
import { addDays, fromLocalInput, toLocalInput } from "../format/clock.ts";
import { useNow } from "../format/now.ts";
import { useClock, useSite, useSiteLanguageName } from "../shell/site.ts";
import { shared, type EntryState } from "./draft.ts";
import type { Standing } from "./online.ts";
import { useEditorWords } from "./use-list-words.ts";
import type { Step } from "./use-publish.ts";

interface PublishDialogProps {
  kind: "publish" | "schedule" | "ask_review";
  title: string;
  state: EntryState;
  /** Where it stood when the question opened. */
  opened: Pick<EntryState, "revision" | "draftRevision">;
  /** What a colleague did meanwhile with where it stands. */
  movedOn: string | undefined;
  entry: { collection: string; id: string };
  /** Ticked before somebody chooses. */
  languages: readonly string[];
  /** Whether a question about languages makes sense. */
  asksLanguages: boolean;
  standingOf: (language: string) => Standing;
  /** What visitors don't see yet, for an entry that is online. */
  changed: readonly { readonly language: string; readonly name: string }[];
  /** What is saved with it and isn't a part of the draft. */
  also?: string | undefined;
  /** The page says how it went. */
  onStep: (step: Step) => Promise<void>;
  /** Shows what a colleague changed in the text instead. */
  onLook: () => void;
  onClose: () => void;
}

/** Asks once before something goes online, or before a colleague is asked: which languages, and when. */
export function PublishDialog({
  kind,
  title,
  state,
  opened,
  movedOn,
  entry,
  languages,
  asksLanguages,
  standingOf,
  changed,
  also,
  onStep,
  onLook,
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
  const { draftRevision, scheduled: planned, review } = state;
  const isStale = draftRevision !== opened.draftRevision;
  const timeOf = (when: string | null) => (when === null ? undefined : fromLocalInput(when, clock));
  const form = useForm<{ languages: readonly string[]; when: string | null }>({
    saved: {
      languages:
        isLater && planned
          ? all.filter((one) => planned.languages.includes(one) || languages.includes(one))
          : languages,
      when: planned
        ? toLocalInput(planned.at, clock)
        : `${addDays(dayOf(now, clock.timeZone), 1)}T09:00`,
    },
    required: isStale ? [] : ["languages", ...(isLater ? (["when"] as const) : [])],
    check: ({ when }) => ({
      when:
        !isStale && isLater && (timeOf(when) ?? Infinity) <= Date.now() ? text.whenPast : undefined,
    }),
    save: async ({ languages: chosen, when }) => {
      if (isStale) return onLook();
      const at = timeOf(when);
      const step: Step =
        isLater && at !== undefined
          ? { kind: "schedule", languages: chosen, at, draftRevision }
          : { kind: isAsking ? "ask_review" : "publish", languages: chosen, draftRevision };
      await onStep(step);
      onClose();
    },
  });
  const at = timeOf(form.values.when);
  // The answer to this person's own step comes before the question closes.
  const hasMovedOn = !isStale && !form.isSaving && state.revision !== opened.revision;
  const chosen = form.values.languages;
  // An entry has one plan, so another one takes its place in every language.
  const unplanned = isLater
    ? (planned?.languages ?? []).filter((language) => !chosen.includes(language))
    : [];
  const isAfterReview =
    kind === "publish" && review?.kind === "asked" && review.revision !== draftRevision;
  const { data: leftOut = [] } = useQuery({
    queryFn: () =>
      api.call("content.left_out", { ...entry, languages: chosen, revision: state.revision }),
    queryKey: ["content.left_out", entry, chosen, state.revision],
    enabled: chosen.length > 0 && !isAsking,
  });
  const says = {
    publish: {
      title: text.publishTitle,
      why: text.publishWhy,
      submit:
        asksLanguages && chosen.length > 0
          ? text.publishIn(chosen.map(languageName))
          : text.publish,
    },
    schedule: {
      title: text.laterTitle,
      why: text.laterWhy,
      submit: at === undefined ? text.publish : text.publishAt(momentInside(at)),
    },
    ask_review: { title: text.askReviewTitle, why: text.askReviewWhy, submit: text.askReview },
  }[kind];
  const goesOut = changed.filter(
    ({ language }) => language === shared || chosen.includes(language),
  );
  const alsoIn =
    !isAsking && goesOut.some(({ language }) => language === shared)
      ? state.published.map((one) => one.language).filter((one) => !chosen.includes(one))
      : [];
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={says.title(title)}
      submit={isStale ? text.seeNews : says.submit}
      needsPerson={
        isStale ? undefined : { kind: isAsking ? "send" : "publish", consequence: says.why }
      }
    >
      <p className="text-muted-foreground">
        {text.savedBy(momentInside(state.updatedAt), state.updatedBy ?? text.byCode)}
      </p>
      {isStale && (
        <Notice tone="bad" title={text.news(state.updatedBy ?? text.byCode)}>
          {text.nothingDone}
        </Notice>
      )}
      {hasMovedOn && (
        <Notice
          tone="waiting"
          title={
            movedOn ?? (review?.kind === "sent_back" ? text.cameBack(review.by) : text.movedOn)
          }
        >
          {text.movedOnWhy}
        </Notice>
      )}
      {isAfterReview && !isStale && (
        <Notice tone="waiting" title={text.changedAfterReview(review.by)}>
          {null}
        </Notice>
      )}
      {planned && unplanned.length > 0 && (
        <Notice
          tone="waiting"
          title={text.endsPlan(unplanned.map(languageName), momentInside(planned.at))}
        >
          {text.endsPlanWhy}
        </Notice>
      )}
      {goesOut.length > 0 && (
        <div>
          <p>{text.changedTitle}</p>
          <ul className="text-muted-foreground list-disc ps-5">
            {goesOut.map(({ name }) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
          {alsoIn.length > 0 && <p>{text.sharedToo(alsoIn.map(languageName))}</p>}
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
