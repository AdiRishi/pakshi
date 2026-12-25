import clsx from "clsx";
import type { ReactNode } from "react";

const tones = {
  good: "bg-success",
  attention: "bg-beak",
  bad: "bg-danger",
  waiting: "ring-2 ring-accent ring-inset",
  off: "ring-[1.5px] ring-control ring-inset",
};
export type Tone = keyof typeof tones;

/** A state in words, with a dot that is quicker to find in a list. */
export const Mark = ({ tone, children }: { tone: Tone; children: ReactNode }) => (
  <span className="inline-flex items-baseline gap-2">
    <span aria-hidden className={clsx("size-2 shrink-0 rounded-full", tones[tone])} />
    <span>{children}</span>
  </span>
);
