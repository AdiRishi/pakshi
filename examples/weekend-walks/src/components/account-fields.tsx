import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from "react";

import type { AccountMessages, ProblemMessage } from "../account-messages";
import { refusal } from "../auth";

export interface Problem {
  field: string;
  message: ProblemMessage;
  /** What the visitor entered is wrong, rather than the connection or the server. */
  wrongEntry: boolean;
}

interface Refusals {
  field: string;
  invalid: ProblemMessage;
  unavailable: ProblemMessage;
  onInvalid?: () => void;
}

interface AttemptOptions {
  startsWith?: Problem | null;
  onSignedOut: () => void;
}

/** Runs one request at a time and explains a refusal beside the field it concerns. */
export function useAttempt<Action extends string>({
  startsWith = null,
  onSignedOut,
}: AttemptOptions) {
  const [pending, setPending] = useState<Action | null>(null);
  const [problem, setProblem] = useState<Problem | null>(startsWith);

  function attempt(action: Action, refusals: Refusals, work: () => Promise<void>) {
    if (pending) return;
    setPending(action);
    setProblem(null);
    work()
      .catch((error: Error) => {
        const reason = refusal(error);
        if (reason === "signed-out") return onSignedOut();
        if (reason === "invalid") refusals.onInvalid?.();
        setProblem({
          field: refusals.field,
          message: reason === "throttled" ? reason : refusals[reason],
          wrongEntry: reason === "invalid",
        });
      })
      .finally(() => setPending(null));
  }

  function reject(field: string, message: ProblemMessage) {
    if (!pending) setProblem({ field, message, wrongEntry: true });
  }

  return { pending, problem, attempt, reject, clearProblem: () => setProblem(null) };
}

interface TextButtonProps extends ComponentProps<"button"> {
  pending: boolean;
}

export function TextButton({ pending, onClick, className = "", ...props }: TextButtonProps) {
  return (
    <button
      {...props}
      type="button"
      aria-disabled={pending}
      className={`link py-2.5 text-left font-medium aria-disabled:cursor-progress ${className}`}
      onClick={(event) => {
        if (!pending) onClick?.(event);
      }}
    />
  );
}

export const quietButtonClass =
  "border-ink hover:bg-ink rounded-lg border-2 px-4 py-2.5 font-bold hover:text-white";

export function QuietButton({ className = "", ...props }: ComponentProps<"button">) {
  return <button {...props} type="button" className={`${quietButtonClass} ${className}`} />;
}

interface FieldProps extends ComponentProps<"input"> {
  id: string;
  label: string;
  hint?: string;
  problem: Problem | null;
  takesFocus?: boolean;
  t: AccountMessages;
  /** Sits over the end of the input. */
  children?: ReactNode;
}

export function Field({
  id,
  label,
  hint,
  problem,
  takesFocus = false,
  t,
  children,
  ...input
}: FieldProps) {
  const field = useRef<HTMLInputElement>(null);
  const shown = problem?.field === id ? problem : null;
  useEffect(() => {
    if (takesFocus) field.current?.focus();
  }, [takesFocus]);
  useEffect(() => {
    if (shown) field.current?.focus();
  }, [shown]);
  const hintId = hint && `${id}-hint`;
  const problemId = shown ? `${id}-problem` : undefined;
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      {hint && (
        <p id={hintId} className="mt-1">
          {hint}
        </p>
      )}
      <div className="relative mt-3">
        <input
          {...input}
          ref={field}
          id={id}
          name={id}
          required
          aria-invalid={shown?.wrongEntry}
          aria-describedby={[problemId, hintId].filter(Boolean).join(" ") || undefined}
        />
        {children}
      </div>
      {shown && (
        <p id={problemId} role="alert" className="mt-2 font-medium text-red-800">
          {t.problems[shown.message]}
        </p>
      )}
    </div>
  );
}

type TypedFieldProps = Omit<FieldProps, "onChange" | "children" | "value"> & {
  value: string;
  onChange: (value: string) => void;
};

export function CodeField({ onChange, ...props }: TypedFieldProps) {
  return (
    <Field
      inputMode="numeric"
      autoComplete="one-time-code"
      className="text-3xl font-bold tracking-[0.3em] tabular-nums"
      {...props}
      onChange={(event) => onChange(event.target.value.replace(/\D/gu, "").slice(0, 6))}
    />
  );
}

export function PasswordField({ onChange, ...props }: TypedFieldProps) {
  const [visible, setVisible] = useState(false);
  return (
    <Field
      {...props}
      type={visible ? "text" : "password"}
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      className="pr-14 text-lg"
      onChange={(event) => onChange(event.target.value)}
    >
      <button
        type="button"
        aria-label={visible ? props.t.hidePassword : props.t.showPassword}
        className="absolute inset-y-0 right-0 grid w-13 place-items-center rounded-lg"
        onClick={() => setVisible(!visible)}
      >
        <svg
          aria-hidden="true"
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z" />
          <circle cx="12" cy="12" r="3" />
          {visible && <path d="M4 20 20 4" />}
        </svg>
      </button>
    </Field>
  );
}

/** Proof of the second step. The kind doubles as the id of the field that takes it. */
export interface Factor {
  kind: "app-code" | "backup-code";
  value: string;
}

export const noFactor: Factor = { kind: "app-code", value: "" };

/** Reads the code as the server expects it, or returns null until it's all there. */
export function readFactor({ kind, value }: Factor) {
  if (kind === "app-code") return value.length === 6 ? value : null;
  const groups = value
    .toLowerCase()
    .replace(/[^a-z0-9]/gu, "")
    .match(/^(.{6})(.{6})(.{6})$/u);
  return groups && groups.slice(1).join("-");
}

export function factorIncomplete({ kind }: Factor): ProblemMessage {
  return kind === "app-code" ? "codeIncomplete" : "backupCodeIncomplete";
}

export function factorRefused({ kind }: Factor): ProblemMessage {
  return kind === "app-code" ? "appCodeRefused" : "backupCodeRefused";
}

interface FactorFieldProps {
  factor: Factor;
  onChange: (factor: Factor) => void;
  pending: boolean;
  problem: Problem | null;
  takesFocus?: boolean;
  hint?: string;
  t: AccountMessages;
}

export function FactorField({
  factor,
  onChange,
  pending,
  problem,
  takesFocus = false,
  hint,
  t,
}: FactorFieldProps) {
  const [switched, setSwitched] = useState(false);
  const shared = {
    id: factor.kind,
    value: factor.value,
    readOnly: pending,
    problem,
    takesFocus: takesFocus || switched,
    t,
  };
  const usesApp = factor.kind === "app-code";
  return (
    <div>
      {usesApp ? (
        <CodeField
          {...shared}
          key="app-code"
          label={t.appCode}
          hint={hint}
          onChange={(value) => onChange({ kind: "app-code", value })}
        />
      ) : (
        <Field
          {...shared}
          key="backup-code"
          label={t.backupCode}
          hint={t.backupCodeHint}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="font-mono text-lg"
          onChange={(event) => onChange({ kind: "backup-code", value: event.target.value })}
        />
      )}
      <TextButton
        pending={pending}
        className="mt-1"
        onClick={() => {
          setSwitched(true);
          onChange({ kind: usesApp ? "backup-code" : "app-code", value: "" });
        }}
      >
        {usesApp ? t.useBackupCode : t.useAppCode}
      </TextButton>
    </div>
  );
}
