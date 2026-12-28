import { Mark, type Tone } from "@repo/ui";

import type { Attempt, SiteState } from "../../projects/states";
import { useWords } from "../../words";
import { words } from "./words";

const tones: Record<SiteState, Tone> = {
  online: "good",
  new: "neutral",
  paused: "waiting",
  offline: "waiting",
  deleted: "bad",
};

/** What visitors get now. */
export const State = ({ state }: { readonly state: SiteState }) => (
  <Mark tone={tones[state]}>{useWords(words).states[state]}</Mark>
);

const attemptTones: Record<Attempt, Tone> = { working: "waiting", refused: "bad", trouble: "bad" };

/** How the last change goes. It stands apart, because visitors can still get an earlier release. */
export const LastAttempt = ({ attempt }: { readonly attempt: Attempt }) => (
  <Mark tone={attemptTones[attempt]}>{useWords(words).attempts[attempt]}</Mark>
);
