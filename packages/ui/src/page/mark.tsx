import clsx from "clsx";
import type { ReactNode } from "react";

/** `waiting` is for what somebody still has to do. */
export type Tone = "neutral" | "waiting" | "good" | "bad";

const dots: Record<Tone, string> = {
  neutral: "border-control border-[1.5px]",
  waiting: "bg-warning",
  good: "bg-success",
  bad: "bg-destructive",
};

/** The state of something in a word or two. The dot only repeats it, for whoever looks quickly. */
export const Mark = ({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) => (
  <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
    <span aria-hidden className={clsx("size-2 shrink-0 rounded-[0.15625rem]", dots[tone])} />
    {children}
  </span>
);
