import { Mark, useFormat, type Tone } from "@repo/ui";

import type { Answer } from "../api.ts";
import { useListWords } from "./use-list-words.ts";

type State = Pick<
  Answer<"content.save_draft">,
  "problem" | "scheduled" | "review" | "published" | "changed" | "offline"
>;

interface EntryMarkProps {
  state: State | null;
  collection: string;
}

/** Where an entry stands, in a few words that a visitor of the office would understand too. */
export function EntryMark({ state, collection }: EntryMarkProps) {
  const text = useListWords(collection);
  const { momentInside } = useFormat();
  const [tone, said]: [Tone, string] = (() => {
    if (state?.problem) return ["bad", text.isStopped];
    if (state?.scheduled) {
      const { at, isOld } = state.scheduled;
      return ["waiting", (isOld ? text.isPlannedOld : text.isPlanned)(momentInside(at))];
    }
    if (state?.review?.kind === "asked") return ["waiting", text.isAsked];
    if (state?.review) return ["waiting", text.isSentBack];
    if (!state?.published.length) return ["neutral", text.isDraft];
    const end = state.offline && momentInside(state.offline.at);
    if (state.changed.length)
      return ["waiting", end === null ? text.isChanged : text.isChangedUntil(end)];
    if (end !== null) return ["good", text.isOnlineUntil(end)];
    return ["good", text.isOnline];
  })();
  return <Mark tone={tone}>{said}</Mark>;
}
