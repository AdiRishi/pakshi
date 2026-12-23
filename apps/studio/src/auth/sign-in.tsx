import { StaffError, type Session } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError, sessionQuery } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Dialog } from "../components/dialog.tsx";
import { PasswordField, TextField } from "../components/field.tsx";
import { Alert } from "../components/states.tsx";
import { AuthFrame } from "./frame.tsx";

export function SignIn() {
  const { t } = useTranslation();
  const client = useQueryClient();
  return (
    <AuthFrame>
      <title>{t("auth.signInTitle")}</title>
      <h1 className="text-2xl">{t("auth.signInTitle")}</h1>
      <SignInForm
        email=""
        onSignedIn={(session) => {
          client.setQueryData(sessionQuery.queryKey, session);
        }}
      />
      <p className="text-muted mt-6 text-pretty">{t("auth.forgot")}</p>
    </AuthFrame>
  );
}

/** Covers Studio without unmounting it, so an expired session never discards unsaved edits. */
export function SignInAgain({ member }: { member: Session }) {
  const { t } = useTranslation();
  const client = useQueryClient();

  async function resume(session: Session) {
    if (session.id !== member.id) {
      location.reload();
      return;
    }
    client.setQueryData(sessionQuery.queryKey, session);
    await client.invalidateQueries({
      predicate: ({ queryKey }) => queryKey[0] !== sessionQuery.queryKey[0],
    });
  }

  return (
    <Dialog
      open
      modal="alert"
      onClose={() => {}}
      title={t("auth.signInAgainTitle")}
      description={t("auth.signInAgainHelp")}
    >
      <SignInForm email={member.email} onSignedIn={(session) => resume(session)} />
    </Dialog>
  );
}

interface SignInFormProps {
  email: string;
  onSignedIn: (session: Session) => void | Promise<void>;
}

function SignInForm({ email: initialEmail, onSignedIn }: SignInFormProps) {
  const { t } = useTranslation();
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const signIn = useMutation({
    mutationFn: (input: { email: string; password: string }) => api.signIn(input),
    meta: { signIn: true },
    onSuccess: onSignedIn,
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (email.trim() && password) signIn.mutate({ email: email.trim(), password });
  }

  function failure(error: Error) {
    if (!(error instanceof StaffError)) return describeError(t, error);
    if (error.status === 400 || error.status === 401) return t("auth.wrong");
    return error.status === 403 ? t("auth.removed") : describeError(t, error);
  }

  return (
    <form noValidate onSubmit={submit} className="mt-6 grid gap-5">
      {signIn.isError && <Alert>{failure(signIn.error)}</Alert>}
      <TextField
        label={t("auth.email")}
        type="email"
        autoComplete="username"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={submitted && !email.trim() ? t("auth.emailRequired") : undefined}
      />
      <PasswordField
        label={t("auth.password")}
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        error={submitted && !password ? t("auth.passwordRequired") : undefined}
      />
      <Button type="submit" variant="primary" pending={signIn.isPending}>
        {t("auth.signIn")}
      </Button>
    </form>
  );
}
