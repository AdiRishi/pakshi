import { useState } from "react";

import { accountMessages } from "../account-messages";
import {
  isEmail,
  requestCode,
  signInWithPassword,
  signOut,
  verifyCode,
  verifySecondStep,
} from "../auth";
import type { Locale } from "../locale";
import { messages } from "../messages";
import {
  CodeField,
  FactorField,
  Field,
  PasswordField,
  TextButton,
  factorIncomplete,
  noFactor,
  readFactor,
  useAttempt,
} from "./account-fields";
import { Button } from "./button";
import { Stop } from "./stop";

interface SignInProps {
  locale: Locale;
  onVerified: () => void;
  cookiesBlocked: boolean;
}

export function SignIn({ locale, onVerified, cookiesBlocked }: SignInProps) {
  const t = messages[locale];
  const account = accountMessages[locale];
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [factor, setFactor] = useState(noFactor);
  const [step, setStep] = useState<"email" | "password" | "code" | "factor">("email");
  const [focus, setFocus] = useState<"email" | "password" | null>(null);
  const [resent, setResent] = useState(false);
  const { pending, problem, attempt, reject, clearProblem } = useAttempt<
    "send" | "verify" | "password" | "factor" | "cancel"
  >({
    startsWith: cookiesBlocked
      ? { field: "email", message: "cookiesBlocked", wrongEntry: false }
      : null,
    onSignedOut: returnToEmail,
  });

  function returnToEmail() {
    clearProblem();
    setResent(false);
    setCode("");
    setFactor(noFactor);
    setFocus("email");
    setStep("email");
  }

  function send() {
    if (!isEmail(email)) return reject("email", "emailInvalid");
    setResent(false);
    attempt(
      "send",
      {
        field: step === "code" ? "code" : "email",
        invalid: "emailInvalid",
        unavailable: "sendFailed",
      },
      async () => {
        await requestCode(email, locale);
        setCode("");
        setPassword("");
        setResent(step === "code");
        setStep("code");
      },
    );
  }

  async function proceed(reached: Awaited<ReturnType<typeof verifyCode>>) {
    if (reached === "signed-in") return onVerified();
    setCode("");
    setPassword("");
    setResent(false);
    setStep("factor");
  }

  function verify() {
    if (code.length !== 6) return reject("code", "codeIncomplete");
    setResent(false);
    attempt(
      "verify",
      {
        field: "code",
        invalid: "codeInvalid",
        unavailable: "signInFailed",
        // Pasting into a full field would keep the refused digits.
        onInvalid: () => setCode(""),
      },
      async () => proceed(await verifyCode(email, code)),
    );
  }

  function checkPassword() {
    if (!isEmail(email)) return reject("email", "emailInvalid");
    if (!password) return reject("password", "passwordMissing");
    attempt(
      "password",
      { field: "password", invalid: "passwordRefused", unavailable: "passwordUnchecked" },
      async () => proceed(await signInWithPassword(email, password)),
    );
  }

  function checkFactor() {
    const proof = readFactor(factor);
    if (!proof) return reject(factor.kind, factorIncomplete(factor));
    attempt(
      "factor",
      {
        field: factor.kind,
        invalid: factor.kind === "app-code" ? "secondStepRefused" : "secondStepBackupRefused",
        unavailable: "signInFailed",
        onInvalid: () => setFactor({ ...factor, value: "" }),
      },
      async () => proceed(await verifySecondStep(email, proof)),
    );
  }

  if (step === "email" || step === "password") {
    const usesPassword = step === "password";
    return (
      <ol className="route trail sign-in">
        <Stop state="here">
          <form
            method="post"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (usesPassword) checkPassword();
              else send();
            }}
          >
            <Field
              id="email"
              type="email"
              autoComplete={usesPassword ? "username" : "email"}
              autoCapitalize="none"
              spellCheck={false}
              className="text-lg"
              label={t.email}
              value={email}
              readOnly={pending !== null}
              onChange={(event) => setEmail(event.target.value)}
              problem={problem}
              takesFocus={focus === "email"}
              t={account}
            />
            {usesPassword && (
              <div className="mt-6">
                <PasswordField
                  id="password"
                  autoComplete="current-password"
                  label={account.password}
                  value={password}
                  readOnly={pending !== null}
                  onChange={setPassword}
                  problem={problem}
                  takesFocus={focus === "password"}
                  t={account}
                />
              </div>
            )}
            <Button pending={pending !== null} className="mt-4 w-full">
              {usesPassword ? (pending ? t.signingIn : t.signIn) : pending ? t.sending : t.sendCode}
            </Button>
          </form>
          <TextButton
            pending={pending !== null}
            className="mt-3"
            onClick={() => {
              clearProblem();
              setPassword("");
              setFocus(usesPassword ? null : email ? "password" : "email");
              setStep(usesPassword ? "email" : "password");
            }}
          >
            {usesPassword ? account.useEmailedCode : account.usePassword}
          </TextButton>
          {usesPassword && <p className="mt-2">{account.forgotPassword}</p>}
        </Stop>
        {!usesPassword && (
          <Stop state="ahead">
            <p>{t.codeAhead}</p>
          </Stop>
        )}
      </ol>
    );
  }

  return (
    <ol className="route trail sign-in">
      <Stop state="passed">
        <p className="text-lg font-bold">{email}</p>
        <TextButton
          pending={pending !== null}
          onClick={() => {
            if (step !== "factor") return returnToEmail();
            attempt(
              "cancel",
              { field: factor.kind, invalid: "cancelFailed", unavailable: "cancelFailed" },
              async () => {
                await signOut();
                returnToEmail();
              },
            );
          }}
        >
          {step === "factor" ? account.startAgain : t.changeEmail}
        </TextButton>
      </Stop>
      {step === "code" ? (
        <Stop key="code" state="here">
          <form
            method="post"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              verify();
            }}
          >
            <CodeField
              id="code"
              label={t.code}
              hint={t.codeHint}
              value={code}
              readOnly={pending !== null}
              onChange={setCode}
              problem={problem}
              takesFocus
              t={account}
            />
            <Button pending={pending !== null} className="mt-4 w-full">
              {pending === "verify" ? t.signingIn : t.signIn}
            </Button>
          </form>
          <TextButton pending={pending !== null} className="mt-3" onClick={send}>
            {pending === "send" ? t.sending : t.sendNewCode}
          </TextButton>
          <output className="block">{resent && t.newCodeSent}</output>
        </Stop>
      ) : (
        <Stop key="factor" state="here">
          <form
            method="post"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              checkFactor();
            }}
          >
            <FactorField
              factor={factor}
              onChange={setFactor}
              pending={pending !== null}
              problem={problem}
              takesFocus
              hint={account.factorHint}
              t={account}
            />
            <Button pending={pending !== null} className="mt-4 w-full">
              {pending === "factor" ? t.signingIn : t.signIn}
            </Button>
          </form>
        </Stop>
      )}
    </ol>
  );
}
