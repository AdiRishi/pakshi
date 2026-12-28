import { dayOf } from "@repo/definition/values";
import {
  CheckField,
  ChecksField,
  FormDialog,
  MomentField,
  Notice,
  TextLink,
  useForm,
  useFormat,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { api } from "../api.ts";
import { addDays, fromLocalInput, toLocalInput } from "../format/clock.ts";
import { useNow } from "../format/now.ts";
import { useClock, useSite, useSiteLanguageName } from "../shell/site.ts";
import { shared, type EntryState } from "./draft.ts";
import type { Standing } from "./online.ts";
import { useEditorWords } from "./use-list-words.ts";
import type { Step } from "./use-publish.ts";

interface Answers {
  readonly languages: readonly string[];
  readonly when: string | null;
  /** What somebody has agreed to, so that another choice asks again. */
  readonly agreed: string;
}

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
  /** What a plan for another language would take back, by the names of the fields. */
  planUndoes: readonly string[];
  /** What else to know before publishing, such as which sizes buyers can get. */
  also?: ReactNode;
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
  planUndoes,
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
  /** What becomes of the plan that is there. An entry has one, so another takes its place. */
  const replaced = ({ languages: chosen, when }: Pick<Answers, "languages" | "when">) => {
    if (!isLater || !planned) return undefined;
    const isMoved = timeOf(when) !== planned.at;
    const ended = planned.languages.filter((one) => !chosen.includes(one));
    const isKept = !isMoved && !planned.isOld;
    if (isKept && !ended.length) return undefined;
    const touched = isKept ? ended : planned.languages;
    return {
      ended,
      isMoved: isMoved && ended.length < planned.languages.length,
      takesDraft: planned.isOld && ended.length < planned.languages.length,
      /** Those that somebody may not have thought of, who came for another language. */
      others: touched.filter((one) => !languages.includes(one)),
      key: JSON.stringify([planned, ended, when]),
    };
  };
  const form = useForm<Answers>({
    saved: {
      languages:
        isLater && planned
          ? all.filter((one) => planned.languages.includes(one) || languages.includes(one))
          : languages,
      when: planned
        ? toLocalInput(planned.at, clock)
        : `${addDays(dayOf(now, clock.timeZone), 1)}T09:00`,
      agreed: "",
    },
    required: isStale ? [] : ["languages", ...(isLater ? (["when"] as const) : [])],
    check: (answers) => {
      if (isStale) return {};
      const plan = replaced(answers);
      return {
        when:
          isLater && (timeOf(answers.when) ?? Infinity) <= Date.now() ? text.whenPast : undefined,
        agreed: plan?.others.length && answers.agreed !== plan.key ? text.agreeFirst : undefined,
      };
    },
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
  const plan = replaced(form.values);
  // These stay planned, with what all languages share as it was then.
  const stillPlanned =
    kind === "publish" ? (planned?.languages ?? []).filter((one) => !chosen.includes(one)) : [];
  const toPlanned = planned && (
    <TextLink
      link={
        // In a tab of its own, so that nobody loses what they have chosen here.
        <Link
          to="/content/$collection/$id/history"
          params={entry}
          search={{ language: planned.languages[0], version: "planned" }}
          target="_blank"
        />
      }
    >
      {text.seePlannedText}
    </TextLink>
  );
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
      {!isStale && planned && plan && (
        <Notice
          tone="waiting"
          title={text.hasPlan(
            asksLanguages ? planned.languages.map(languageName) : [],
            momentInside(planned.at),
          )}
        >
          {plan.ended.length > 0 && <p>{text.planEnds(plan.ended.map(languageName))}</p>}
          {plan.isMoved && at !== undefined && <p>{text.planMoves(momentInside(at))}</p>}
          {plan.takesDraft && <p>{text.planTakesDraft}</p>}
          {toPlanned}
        </Notice>
      )}
      {!isStale && planned && stillPlanned.length > 0 && planUndoes.length > 0 && (
        <Notice
          tone="waiting"
          title={text.planUndoes(stillPlanned.map(languageName), momentInside(planned.at))}
        >
          <p>{text.planUndoesWhy(planUndoes)}</p>
          {toPlanned}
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
      {also}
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
      {plan && plan.others.length > 0 && !isStale && (
        <CheckField
          label={text.agreesToReplace(plan.others.map(languageName))}
          isRequired
          value={form.values.agreed === plan.key}
          onChange={(agrees) => form.change("agreed", agrees ? plan.key : "")}
          error={form.field("agreed").error}
        />
      )}
    </FormDialog>
  );
}
