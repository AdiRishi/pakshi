import { Mark, useFormat, type Tone } from "@repo/ui";

import type { Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { words } from "./list-words.ts";

type State = Pick<
  Answer<"content.save_draft">,
  "problem" | "scheduled" | "review" | "published" | "changed" | "offline"
>;

/** Where an entry stands, in a few words that a visitor of the office would understand too. */
export function EntryMark({ state }: { state: State | null }) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const [tone, said]: [Tone, string] = (() => {
    if (state?.problem) return ["bad", text.isStopped];
    if (state?.scheduled) return ["waiting", text.isPlanned(momentInside(state.scheduled.at))];
    if (state?.review?.kind === "asked") return ["waiting", text.isAsked];
    if (state?.review) return ["waiting", text.isSentBack];
    if (!state?.published.length) return ["neutral", text.isDraft];
    if (state.changed.length) return ["waiting", text.isChanged];
    if (state.offline) return ["good", text.isOnlineUntil(momentInside(state.offline.at))];
    return ["good", text.isOnline];
  })();
  return <Mark tone={tone}>{said}</Mark>;
}
