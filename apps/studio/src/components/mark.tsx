import clsx from "clsx";
import type { ReactNode } from "react";

const tones = {
  good: "bg-mint-ink",
  attention: "bg-beak ring-2 ring-beak-wash",
  bad: "bg-danger ring-2 ring-danger-wash",
  off: "ring-[1.5px] ring-control ring-inset",
};

export type Tone = keyof typeof tones;

export function Mark({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className={clsx("size-2 shrink-0 rounded-full", tones[tone])} />
      {children}
    </span>
  );
}
