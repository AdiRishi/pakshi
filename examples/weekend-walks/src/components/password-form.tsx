import { useState } from "react";

import { accountMessages } from "../account-messages";
import { savePassword, signInWithPassword } from "../auth";
import type { Locale } from "../locale";
import { CodeField, PasswordField, useAttempt } from "./account-fields";
import { AccountForm, StepTitle } from "./account-form";
import { RequestSecurityCode, ResendSecurityCode } from "./security-code";
import { Stop } from "./stop";

interface PasswordFormProps {
  email: string;
  locale: Locale;
  /** The account already has a password, so saving ends every session. */
  replaces: boolean;
  onSaved: () => void;
  onCancel: () => void;
  onSignedOut: () => void;
}

export function PasswordForm({
  email,
  locale,
  replaces,
  onSaved,
  onCancel,
  onSignedOut,
}: PasswordFormProps) {
  const t = accountMessages[locale];
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const { pending, problem, attempt, reject } = useAttempt<"save">({ onSignedOut });

  function save() {
    if (code.length !== 6) return reject("security-code", "codeIncomplete");
    if (password.length < 12 || password.length > 128) {
      return reject("new-password", "passwordLength");
    }
    attempt(
      "save",
      {
        field: "security-code",
        invalid: "codeInvalid",
        unavailable: "changeUnconfirmed",
        onInvalid: () => setCode(""),
      },
      async () => {
        await savePassword({ email, otp: code, password });
        if (!replaces) return onSaved();
        const reached = await signInWithPassword(email, password).catch(() => null);
        if (reached === "signed-in") onSaved();
        else onSignedOut();
      },
    );
  }

  if (!sent) {
    return (
      <ol className="route trail sign-in">
        <Stop key="send" state="here">
          <StepTitle>{t.checkIdentity}</StepTitle>
          <RequestSecurityCode
            email={email}
            locale={locale}
            onSent={() => setSent(true)}
            onCancel={onCancel}
            onSignedOut={onSignedOut}
          />
        </Stop>
        <Stop key="save" state="ahead">
          <p>{t.choosePassword}</p>
        </Stop>
      </ol>
    );
  }

  return (
    <ol className="route trail sign-in">
      <Stop key="send" state="passed">
        <p className="font-bold">{t.codeSent}</p>
        <ResendSecurityCode
          email={email}
          locale={locale}
          busy={pending !== null}
          onSent={() => setCode("")}
          onSignedOut={onSignedOut}
        />
      </Stop>
      <Stop key="save" state="here">
        <StepTitle>{t.choosePassword}</StepTitle>
        <AccountForm
          onSubmit={save}
          onCancel={onCancel}
          pending={pending !== null}
          submit={pending ? t.saving : t.savePassword}
          t={t}
        >
          <div className="mt-4 grid max-w-[26rem] gap-6">
            <CodeField
              id="security-code"
              label={t.emailedCode}
              value={code}
              readOnly={pending !== null}
              onChange={setCode}
              problem={problem}
              takesFocus
              t={t}
            />
            <div>
              {/* Tells a password manager which account the new password belongs to. */}
              <input type="email" autoComplete="username" value={email} readOnly hidden />
              <PasswordField
                id="new-password"
                autoComplete="new-password"
                label={t.newPassword}
                hint={t.newPasswordHint}
                value={password}
                readOnly={pending !== null}
                onChange={setPassword}
                problem={problem}
                t={t}
              />
            </div>
          </div>
        </AccountForm>
      </Stop>
    </ol>
  );
}
