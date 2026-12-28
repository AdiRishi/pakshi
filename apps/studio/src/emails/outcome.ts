import type { Tone } from "@repo/ui";

import type { Delivery } from "./data.ts";

const tones: Record<Delivery["state"], Tone> = {
  queued: "neutral",
  captured: "neutral",
  accepted: "good",
  retrying: "waiting",
  uncertain: "waiting",
  refused: "bad",
  failed: "bad",
  skipped: "neutral",
};
export const toneOf = ({ state }: Pick<Delivery, "state">) => tones[state];

/** Where somebody has to find out what became of it. */
export const needsLook = ({ state }: Pick<Delivery, "state">) =>
  state === "refused" || state === "failed" || state === "uncertain";
