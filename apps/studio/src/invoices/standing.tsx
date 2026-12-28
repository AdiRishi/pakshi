import { Mark, type Tone } from "@repo/ui";

import { useWords } from "../i18n/words.ts";
import type { Standing } from "./data.ts";
import { words } from "./words.ts";

const tones: Record<Standing, Tone> = {
  archiving: "neutral",
  pending: "waiting",
  unknown: "waiting",
  rejected: "bad",
  ready: "good",
};

/** Whether the buyer can have a document, and what holds it back. */
export function StandingMark({ standing }: { standing: Standing }) {
  const text = useWords(words);
  return <Mark tone={tones[standing]}>{text.standing[standing]}</Mark>;
}
