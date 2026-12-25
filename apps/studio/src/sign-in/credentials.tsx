import { StaffRefusal } from "@repo/staff-client";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { PasswordField, TextField } from "../components/field.tsx";
import { useExplain } from "../errors.ts";
import { SignInForm } from "./form.tsx";

interface CredentialsProps {
  email?: string;
  onSignedIn: () => void | Promise<void>;
}

/** Email and password, and then the code for whoever has an authenticator app. */
export function Credentials({ email: known = "", onSignedIn }: CredentialsProps) {
  const [needsCode, setNeedsCode] = useState(false);
  const [email, setEmail] = useState(known);
  return needsCode ? (
    <CodeForm onSignedIn={onSignedIn} onStartAgain={() => setNeedsCode(false)} />
  ) : (
    <PasswordForm
      email={email}
      onEmail={setEmail}
      onSignedIn={onSignedIn}
      onCode={() => setNeedsCode(true)}
    />
  );
}

interface PasswordFormProps {
  email: string;
  onEmail: (email: string) => void;
  onSignedIn: () => void | Promise<void>;
  onCode: () => void;
}

function PasswordForm({ email, onEmail, onSignedIn, onCode }: PasswordFormProps) {
  const { t } = useTranslation();
  const explain = useExplain();
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);
  const signIn = useMutation({
    mutationFn: async () => {
      const { needsCode } = await api.signIn("sign_in.start", { email, password });
      if (needsCode) onCode();
      else await onSignedIn();
    },
  });
  return (
    <SignInForm
      action={t("signIn.action")}
      sending={signIn}
      explain={(error) =>
        error instanceof StaffRefusal && error.code === "invalid"
          ? t("signIn.wrong")
          : explain(error)
      }
      onSubmit={() => {
        setTried(true);
        if (email.trim() && password) signIn.mutate();
      }}
    >
      <TextField
        label={t("signIn.email")}
        type="email"
        autoComplete="username"
        value={email}
        onChange={({ target }) => onEmail(target.value)}
        error={tried && !email.trim() ? t("signIn.emailMissing") : undefined}
      />
      <PasswordField
        label={t("signIn.password")}
        autoComplete="current-password"
        value={password}
        onChange={({ target }) => setPassword(target.value)}
        error={tried && !password ? t("signIn.passwordMissing") : undefined}
      />
    </SignInForm>
  );
}

interface CodeFormProps {
  onSignedIn: () => void | Promise<void>;
  onStartAgain: () => void;
}

export function CodeForm({ onSignedIn, onStartAgain }: CodeFormProps) {
  const { t } = useTranslation();
  const explain = useExplain();
  const [code, setCode] = useState("");
  const [tried, setTried] = useState(false);
  const finish = useMutation({
    mutationFn: async () => {
      await api.signIn("sign_in.finish", { code });
      await onSignedIn();
    },
  });
  return (
    <>
      <SignInForm
        action={t("signIn.action")}
        sending={finish}
        explain={(error) =>
          error instanceof StaffRefusal && error.code === "invalid"
            ? t("signIn.codeWrong")
            : explain(error)
        }
        onSubmit={() => {
          setTried(true);
          if (code.trim()) finish.mutate();
        }}
      >
        <TextField
          label={t("signIn.code")}
          help={t("signIn.codeHelp")}
          // The person has just pressed a button to get here.
          // oxlint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          value={code}
          onChange={({ target }) => setCode(target.value)}
          error={tried && !code.trim() ? t("signIn.codeMissing") : undefined}
        />
      </SignInForm>
      <button
        type="button"
        onClick={onStartAgain}
        className="text-muted hover:text-ink mt-6 underline underline-offset-4"
      >
        {t("signIn.startAgain")}
      </button>
    </>
  );
}
