import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from "react";

import { type Visitor, refusal, requestCode, verifyCode } from "../auth";
import type { Locale } from "../locale";
import { type Messages, messages } from "../messages";
import { Button } from "./button";

type ProblemMessage = keyof Messages["signInProblems"];

const sendProblems = {
  invalid: "emailInvalid",
  throttled: "throttled",
  unavailable: "sendFailed",
} satisfies Record<ReturnType<typeof refusal>, ProblemMessage>;

const verifyProblems = {
  invalid: "codeInvalid",
  throttled: "throttled",
  unavailable: "signInFailed",
} satisfies Record<ReturnType<typeof refusal>, ProblemMessage>;

const entryProblems: readonly ProblemMessage[] = ["emailInvalid", "codeIncomplete", "codeInvalid"];

interface Problem {
  message: ProblemMessage;
}

interface FieldProps extends ComponentProps<"input"> {
  id: string;
  label: string;
  hint?: string;
  problem: Problem | null;
  takesFocus: boolean;
  t: Messages;
}

function Field({ id, label, hint, problem, takesFocus, t, ...input }: FieldProps) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (takesFocus) field.current?.focus();
  }, [takesFocus]);
  useEffect(() => {
    if (problem) field.current?.focus();
  }, [problem]);
  const hintId = hint && `${id}-hint`;
  const problemId = problem ? `${id}-problem` : undefined;
  return (
    <>
      <label htmlFor={id}>{label}</label>
      {hint && (
        <p id={hintId} className="mt-1">
          {hint}
        </p>
      )}
      <input
        {...input}
        ref={field}
        id={id}
        name={id}
        required
        aria-invalid={problem ? entryProblems.includes(problem.message) : undefined}
        aria-describedby={[problemId, hintId].filter(Boolean).join(" ") || undefined}
      />
      {problem && (
        <p id={problemId} role="alert" className="mt-2 font-medium text-red-800">
          {t.signInProblems[problem.message]}
        </p>
      )}
    </>
  );
}

function Stop({ state, children }: { state: "here" | "ahead" | "passed"; children: ReactNode }) {
  return (
    <li data-stop={state} aria-current={state === "here" ? "step" : undefined}>
      {children}
    </li>
  );
}

interface SignInProps {
  locale: Locale;
  onSignedIn: (visitor: Visitor) => void;
}

export function SignIn({ locale, onSignedIn }: SignInProps) {
  const t = messages[locale];
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"start" | "code" | "change-email">("start");
  const [pending, setPending] = useState<"send" | "verify" | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [resent, setResent] = useState(false);

  function begin(action: "send" | "verify") {
    setPending(action);
    setProblem(null);
    setResent(false);
  }

  function send() {
    begin("send");
    requestCode(email, locale)
      .then(() => {
        setCode("");
        setResent(step === "code");
        setStep("code");
      })
      .catch((error: Error) => setProblem({ message: sendProblems[refusal(error)] }))
      .finally(() => setPending(null));
  }

  function verify() {
    begin("verify");
    verifyCode(email, code)
      .then((visitor) => {
        if (visitor) {
          onSignedIn(visitor);
          return;
        }
        setCode("");
        setProblem({ message: "cookiesBlocked" });
      })
      .catch((error: Error) => {
        const reason = refusal(error);
        // Pasting into a full field would keep the refused digits.
        if (reason === "invalid") setCode("");
        setProblem({ message: verifyProblems[reason] });
      })
      .finally(() => setPending(null));
  }

  if (step !== "code") {
    return (
      <ol className="route sign-in">
        <Stop state="here">
          <form
            method="post"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (pending) return;
              if (event.currentTarget.checkValidity()) send();
              else setProblem({ message: "emailInvalid" });
            }}
          >
            <Field
              id="email"
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              className="mt-3 text-lg"
              label={t.email}
              value={email}
              readOnly={pending !== null}
              onChange={(event) => setEmail(event.target.value)}
              problem={problem}
              takesFocus={step === "change-email"}
              t={t}
            />
            <Button pending={pending !== null} className="mt-4 w-full">
              {pending ? t.sending : t.sendCode}
            </Button>
          </form>
        </Stop>
        <Stop state="ahead">
          <p>{t.codeAhead}</p>
        </Stop>
      </ol>
    );
  }

  return (
    <ol className="route sign-in">
      <Stop state="passed">
        <p className="text-lg font-bold">{email}</p>
        <button
          type="button"
          className="link py-1 font-medium"
          aria-disabled={pending !== null}
          onClick={() => {
            if (pending) return;
            setProblem(null);
            setResent(false);
            setStep("change-email");
          }}
        >
          {t.changeEmail}
        </button>
      </Stop>
      <Stop state="here">
        <form
          method="post"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (pending) return;
            if (code.length === 6) verify();
            else setProblem({ message: "codeIncomplete" });
          }}
        >
          <Field
            id="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            className="mt-3 text-3xl font-bold tracking-[0.3em] tabular-nums"
            label={t.code}
            hint={t.codeHint}
            value={code}
            readOnly={pending !== null}
            onChange={(event) => setCode(event.target.value.replace(/\D/gu, "").slice(0, 6))}
            problem={problem}
            takesFocus
            t={t}
          />
          <Button pending={pending !== null} className="mt-4 w-full">
            {pending === "verify" ? t.signingIn : t.signIn}
          </Button>
        </form>
        <button
          type="button"
          className="link mt-4 py-1 font-medium"
          aria-disabled={pending !== null}
          onClick={() => {
            if (!pending) send();
          }}
        >
          {pending === "send" ? t.sending : t.sendNewCode}
        </button>
        <output className="block">{resent && t.newCodeSent}</output>
      </Stop>
    </ol>
  );
}
