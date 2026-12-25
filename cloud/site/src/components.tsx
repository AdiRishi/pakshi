import { useHydrated } from "@tanstack/react-router";
import { type ComponentProps, type ReactNode, useState, useTransition } from "react";

const tones = {
  online: "bg-accent",
  working: "bg-beak motion-safe:animate-pulse",
  suspended: "bg-danger",
  new: "ring-control ring-[1.5px] ring-inset",
};

/** A state in words, with a dot that is quicker to find in a list. */
export const State = ({
  tone,
  children,
}: {
  readonly tone: keyof typeof tones;
  readonly children: ReactNode;
}) => (
  <span className="inline-flex items-baseline gap-2.5">
    <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${tones[tone]}`} />
    <span>{children}</span>
  </span>
);

/** Something to type into a terminal. */
export function Command({ children }: { readonly children: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard.writeText(children).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }, reportError);
  };
  return (
    <div className="bg-night text-night-ink flex items-center justify-between gap-3 rounded-lg py-1.5 pr-1.5 pl-4">
      <code className="overflow-x-auto font-mono text-[0.95rem] whitespace-nowrap">{children}</code>
      <button
        type="button"
        onClick={copy}
        className="text-night-muted min-h-10 shrink-0 rounded-md px-3 text-sm font-semibold hover:text-white"
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/**
 * The main button of a page. Before React runs, the browser would send the form itself and lose what
 * somebody typed, so until then it can't be pressed.
 */
export const Action = ({
  isBusy,
  ...button
}: ComponentProps<"button"> & { readonly isBusy: boolean }) => (
  <button
    {...button}
    disabled={!useHydrated() || isBusy}
    aria-busy={isBusy}
    className="bg-action text-action-ink hover:bg-action-hover inline-flex min-h-12 items-center justify-center rounded-lg px-5 font-semibold aria-busy:opacity-60"
  />
);

/** Runs what a button does. The task returns what is wrong, or nothing. */
export function useTask() {
  const [problem, setProblem] = useState<string>();
  const [isBusy, start] = useTransition();
  const run = (task: () => Promise<string | undefined | void>) =>
    start(async () => {
      try {
        setProblem((await task()) ?? undefined);
      } catch {
        setProblem("That didn’t work. Check your connection and try again.");
      }
    });
  return { run, isBusy, problem };
}
