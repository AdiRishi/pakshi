import { StaffError, type Session } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError, sessionQuery } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Dialog } from "../components/dialog.tsx";
import { minimumPassword, PasswordField, TextField } from "../components/field.tsx";
import { Alert } from "../components/states.tsx";
import { AuthFrame } from "./frame.tsx";

export function SignIn({ resetEmail }: { resetEmail: string | undefined }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  return (
    <AuthFrame>
      <title>{t("auth.signInTitle")}</title>
      <h1 className="text-2xl">{t("auth.signInTitle")}</h1>
      {resetEmail && (
        <output className="text-mint-ink mt-2 block text-pretty">{t("auth.changed")}</output>
      )}
      <CredentialsForm
        email={resetEmail ?? ""}
        onSignedIn={(session) => {
          client.setQueryData(sessionQuery.queryKey, session);
        }}
      />
      <p className="text-muted mt-6 text-pretty">{t("auth.forgot")}</p>
    </AuthFrame>
  );
}

interface ResetProps {
  token: string;
  onDone: (email: string) => void;
}

export function ResetPassword(props: ResetProps) {
  const { t } = useTranslation();
  return (
    <AuthFrame>
      <title>{t("auth.resetTitle")}</title>
      <h1 className="text-2xl">{t("auth.resetTitle")}</h1>
      <p className="text-muted mt-2 text-pretty">{t("auth.resetHelp")}</p>
      <CredentialsForm {...props} />
      <a
        href={location.pathname}
        className="text-muted decoration-control hover:text-ink mt-6 inline-block underline underline-offset-4"
      >
        {t("auth.toSignIn")}
      </a>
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
      <CredentialsForm email={member.email} onSignedIn={(session) => resume(session)} />
      <p className="text-muted mt-6 text-pretty">{t("auth.forgot")}</p>
    </Dialog>
  );
}

interface SignInFormProps {
  email: string;
  onSignedIn: (session: Session) => void | Promise<void>;
}

function CredentialsForm(props: SignInFormProps | ResetProps) {
  const { t } = useTranslation();
  const reset = "token" in props;
  const [email, setEmail] = useState(reset ? "" : props.email);
  const [password, setPassword] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const validPassword = reset ? password.length >= minimumPassword : !!password;
  const action = useMutation({
    mutationFn: async (input: Parameters<typeof api.signIn>[0]) => {
      if (reset) {
        await api.resetPassword({ ...input, token: props.token });
        props.onDone(input.email);
      } else {
        await props.onSignedIn(await api.signIn(input));
      }
    },
    meta: { signIn: true },
    gcTime: 0,
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (email.trim() && validPassword) action.mutate({ email: email.trim(), password });
  }

  function failure(error: Error) {
    if (!(error instanceof StaffError)) return describeError(t, error);
    if (reset && (error.status === 400 || error.status === 410)) return t("auth.resetInvalid");
    if (error.status === 400 || error.status === 401) return t("auth.wrong");
    return error.status === 403 ? t("auth.removed") : describeError(t, error);
  }

  return (
    <form noValidate onSubmit={submit} className="mt-6 grid gap-5">
      {action.isError && <Alert>{failure(action.error)}</Alert>}
      <TextField
        label={t("auth.email")}
        type="email"
        autoComplete="username"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={submitted && !email.trim() ? t("auth.emailRequired") : undefined}
      />
      <PasswordField
        label={t(reset ? "auth.newPassword" : "auth.password")}
        autoComplete={reset ? "new-password" : "current-password"}
        help={reset ? t("auth.passwordRule") : undefined}
        maxLength={reset ? 128 : undefined}
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        error={
          submitted && !validPassword
            ? t(reset ? "auth.passwordRule" : "auth.passwordRequired")
            : undefined
        }
      />
      <Button type="submit" variant="primary" pending={action.isPending}>
        {t(reset ? "auth.reset" : "auth.signIn")}
      </Button>
    </form>
  );
}
