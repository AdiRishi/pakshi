import type { EntryState } from "./draft.ts";
import { useEditorWords } from "./use-list-words.ts";

/** Gives a function that says what a colleague did with where an entry stands. */
export function useStepText(collection: string) {
  const text = useEditorWords(collection);
  return ({ did, by }: NonNullable<EntryState["lastStep"]>) =>
    did === "due" || did === "over" ? text.byTime[did] : text.steps[did](by ?? text.somebody);
}
