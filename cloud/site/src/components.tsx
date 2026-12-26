import type { Notice } from "@repo/cloud-contract";
import { useHydrated } from "@tanstack/react-router";
import { type ComponentProps, type ReactNode, useState } from "react";
import { z } from "zod";

const tones = {
  online: "bg-accent",
  working: "bg-beak motion-safe:animate-pulse",
  suspended: "bg-danger",
  deleted: "bg-danger",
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
      <code className="min-w-0 font-mono text-[0.95rem] break-words">{children}</code>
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

/** What whoever works on a project should know about its data. */
export const Notices = ({ notices }: { readonly notices: readonly Notice[] }) =>
  notices.map(({ title, text, command }) => (
    <section key={title} className="mt-8 max-w-xl">
      <h2>{title}</h2>
      <p className="mt-2 break-words">{text}</p>
      {command !== null && (
        <div className="mt-3">
          <Command>{command}</Command>
        </div>
      )}
    </section>
  ));

/**
 * The main button of a page. A form that an action knows works without JavaScript. Everything else only
 * does something once React runs, and until then it can't be pressed.
 */
export const Action = ({
  isBusy,
  needsScript = false,
  ...button
}: ComponentProps<"button"> & { readonly isBusy: boolean; readonly needsScript?: boolean }) => {
  const isReady = useHydrated() || !(needsScript || button.onClick);
  return (
    <button
      {...button}
      disabled={!isReady || isBusy}
      aria-busy={isBusy}
      className="bg-action text-action-ink hover:bg-action-hover inline-flex min-h-12 items-center justify-center rounded-lg px-5 font-semibold aria-busy:opacity-60"
    />
  );
};

interface Refused {
  readonly message: string;
  readonly fields: { readonly [name: string]: string };
}
/** Why nothing was saved, with what is wrong about each value. */
export const whyNot = (refused: Refused | null) =>
  refused ? [refused.message, ...Object.values(refused.fields)].join(" ") : undefined;

export const Problem = ({
  id,
  children,
}: {
  readonly id?: string;
  readonly children: string | undefined;
}) =>
  children === undefined ? null : (
    <p id={id} role="alert" className="text-danger mt-3 break-words whitespace-pre-wrap">
      {children}
    </p>
  );

export const Code = ({ children }: { readonly children: string }) => (
  <code className="font-mono text-[0.95em] break-words">{children}</code>
);

/** For what is less important than the main button of a page. It waits for React, unless it sends a form. */
export const Quiet = ({
  isDanger = false,
  disabled = false,
  ...button
}: ComponentProps<"button"> & { readonly isDanger?: boolean }) => (
  <button
    type="button"
    {...button}
    disabled={(!useHydrated() && button.type !== "submit") || disabled}
    className={`link min-h-11 shrink-0 ${isDanger ? "text-danger" : ""}`}
  />
);

/** The button that somebody pressed is gone, and the keyboard goes on from here. */
const focus = (button: HTMLButtonElement | null) => button?.focus();

/** Says first what a button does, and does it after a second press. */
export function Sure({
  label,
  children,
  yes,
  isBusy,
  onYes,
}: {
  readonly label: string;
  /** What happens then. */
  readonly children: ReactNode;
  readonly yes: string;
  readonly isBusy: boolean;
  readonly onYes: () => void;
}) {
  const [isAsking, setIsAsking] = useState(false);
  if (!isAsking)
    return (
      <Quiet isDanger disabled={isBusy} onClick={() => setIsAsking(true)}>
        {label}
      </Quiet>
    );
  return (
    <fieldset className="border-danger my-2 w-full border-l-4 py-1 pl-4">
      <p className="max-w-lg">{children}</p>
      <div className="flex flex-wrap gap-x-6">
        <Quiet
          isDanger
          disabled={isBusy}
          onClick={() => {
            onYes();
            setIsAsking(false);
          }}
        >
          {yes}
        </Quiet>
        <Quiet ref={focus} onClick={() => setIsAsking(false)}>
          No
        </Quiet>
      </div>
    </fieldset>
  );
}

const Typed = z.record(z.string(), z.string());

/**
 * What somebody typed into a form. State would miss what they typed before React ran, which takes a
 * moment on a slow phone.
 */
export const typedIn = (form: HTMLFormElement) =>
  Typed.parse(Object.fromEntries(new FormData(form)));

/** A field with its label above, and what is wrong with it below. */
export const Field = ({
  label,
  help,
  error,
  ...input
}: ComponentProps<"input"> & {
  readonly id: string;
  readonly label: string;
  readonly help?: string | undefined;
  readonly error?: string | undefined;
}) => (
  <div>
    <label htmlFor={input.id} className="block font-semibold">
      {label}
    </label>
    <input
      required
      autoCapitalize="none"
      autoComplete="off"
      spellCheck={false}
      aria-describedby={help === undefined ? undefined : `${input.id}-help`}
      name={input.id}
      {...input}
      className="input mt-1.5"
    />
    {help !== undefined && (
      <p id={`${input.id}-help`} className="text-muted mt-1.5">
        {help}
      </p>
    )}
    <Problem>{error}</Problem>
  </div>
);
