import { Mark, type Tone } from "@repo/ui";

import type { SiteState } from "../../projects/states";
import { useWords } from "../../words";
import { words } from "./words";

const tones: Record<SiteState, Tone> = {
  online: "good",
  new: "neutral",
  working: "waiting",
  refused: "bad",
  trouble: "bad",
  paused: "waiting",
  offline: "bad",
  deleted: "bad",
};

export const State = ({ state }: { readonly state: SiteState }) => (
  <Mark tone={tones[state]}>{useWords(words).states[state]}</Mark>
);
