import { isSameEverywhere } from "@repo/definition";
import { toast, useFormat } from "@repo/ui";
import { useState } from "react";

import { useSite, type Collection } from "../shell/site.ts";
import type { EntryState } from "./draft.ts";
import { languagesToOffer } from "./online.ts";
import { PublishDialog } from "./publish-dialog.tsx";
import type { OpenEntry } from "./use-entry.ts";
import { useEditorWords } from "./use-list-words.ts";
import type { Step } from "./use-publish.ts";
import { useStepText } from "./use-step-text.ts";

/** A question about one saved text, which stays about that text however long it is open. */
interface Deciding {
  readonly kind: "publish" | "schedule" | "ask_review";
  readonly opened: EntryState;
}

interface DecisionOptions {
  collection: Collection;
  open: OpenEntry;
  /** The language that this person looks at. */
  language: string;
  /** What is saved with a publication and isn't a part of the draft. */
  also?: string | undefined;
  /** `false` if the page shows what is in the way. */
  onStep: (step: Step) => Promise<boolean>;
  onSeeNews: () => void;
}

/** Asks before a draft goes online, or before a colleague is asked to put it there. */
export function useDecision({
  collection,
  open,
  language,
  also,
  onStep,
  onSeeNews,
}: DecisionOptions) {
  const text = useEditorWords(collection.name);
  const sayStep = useStepText(collection.name);
  const { momentInside } = useFormat();
  const { languages } = useSite();
  const [deciding, setDeciding] = useState<Deciding>();
  const { draft, state, step: taken, news, entry, title, changed, standing, planUndoes } = open;
  const asksLanguage = languages.length > 1 && !isSameEverywhere(collection);

  /** Saves what is typed and gives where that stands. What a colleague changed is looked at first. */
  async function readDraft() {
    if (!(await draft.save({ isForced: true }))) return undefined;
    const { state: current, news: unseen } = draft.read();
    if (!unseen) return current ?? undefined;
    onSeeNews();
    return undefined;
  }

  const question = state && deciding && (
    <PublishDialog
      kind={deciding.kind}
      title={title}
      state={state}
      opened={deciding.opened}
      movedOn={taken ? sayStep(taken) : undefined}
      entry={entry}
      languages={
        state.review?.kind === "asked"
          ? state.review.languages
          : asksLanguage
            ? languagesToOffer(collection, languages, language)
            : languages
      }
      asksLanguages={asksLanguage}
      standingOf={standing}
      changed={changed}
      planUndoes={planUndoes}
      also={deciding.kind === "publish" ? also : undefined}
      onStep={async (step) => {
        if (!(await onStep(step))) return;
        if (step.kind === "schedule") toast.success(text.isPlanned(momentInside(step.at)));
        else toast.success(step.kind === "publish" ? text.isOnline : text.isAsked);
      }}
      onLook={() => {
        setDeciding(undefined);
        if (news) onSeeNews();
      }}
      onClose={() => setDeciding(undefined)}
    />
  );
  return {
    readDraft,
    decide: async (kind: Deciding["kind"]) => {
      const current = await readDraft();
      if (current) setDeciding({ kind, opened: current });
    },
    question,
  };
}
