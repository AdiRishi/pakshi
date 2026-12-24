import { StaffError } from "@pakshi/staff";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { accountsQuery, api, describeError, sessionQuery } from "../api.ts";
import { Button } from "../components/button.tsx";
import { minimumPassword, PasswordField, TextField } from "../components/field.tsx";
import { Segments } from "../components/segments.tsx";
import { Alert } from "../components/states.tsx";
import { AuthFrame } from "./frame.tsx";

interface AcceptInvitationProps {
  token: string;
  onDone: () => void;
}

export function AcceptInvitation({ token, onDone }: AcceptInvitationProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { data: accounts } = useQuery(accountsQuery);
  const [account, setAccount] = useState<"new" | "existing">("new");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const accept = useMutation({
    mutationFn: (input: { token: string; name: string; password: string }) => api.accept(input),
    meta: { signIn: true },
    onSuccess: (session) => {
      client.setQueryData(sessionQuery.queryKey, session);
      onDone();
    },
    onError: (error) => {
      if (!(error instanceof StaffError) || error.status !== 401) return;
      setAccount("existing");
      setPassword("");
      setSubmitted(false);
    },
  });

  const isNew = account === "new";
  const nameMissing = isNew && !name.trim();
  const passwordInvalid = isNew ? password.length < minimumPassword : !password;

  function submit(event: SubmitEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (nameMissing || passwordInvalid) return;
    // The server ignores the name when the invited email already has an account.
    accept.mutate({ token, name: isNew ? name.trim() : "", password });
  }

  function passwordError() {
    if (!submitted || !passwordInvalid) return;
    return t(isNew ? "auth.passwordRule" : "auth.passwordRequired");
  }

  function failure(error: Error) {
    if (!(error instanceof StaffError)) return describeError(t, error);
    if (error.status === 410) return t("auth.inviteExpired");
    if (error.status !== 400 && error.status !== 401) return describeError(t, error);
    return t(accept.variables?.name ? "auth.inviteWrong" : "auth.inviteNoMatch");
  }

  return (
    <AuthFrame>
      <title>{t("auth.inviteTitle")}</title>
      <h1 className="text-2xl">{t("auth.inviteTitle")}</h1>
      <p className="text-muted mt-2 text-pretty">
        {t(isNew ? "auth.inviteHelp" : "auth.inviteReturning")}
      </p>
      <form noValidate onSubmit={submit} className="mt-6 grid gap-5">
        <Segments
          label={t("auth.kind")}
          value={account}
          onChange={(next) => {
            setAccount(next);
            setPassword("");
            setSubmitted(false);
            accept.reset();
          }}
          options={[
            { value: "new", label: t("auth.newAccount") },
            { value: "existing", label: t("auth.existingAccount") },
          ]}
        />
        {accept.isError && <Alert>{failure(accept.error)}</Alert>}
        {isNew && (
          <TextField
            label={t("auth.name")}
            autoComplete="name"
            maxLength={128}
            value={name}
            onChange={(event) => setName(event.target.value)}
            error={submitted && nameMissing ? t("auth.nameRequired") : undefined}
          />
        )}
        <PasswordField
          key={account}
          label={t(isNew ? "auth.newPassword" : "auth.currentPassword")}
          help={isNew ? t("auth.passwordRule") : undefined}
          autoComplete={isNew ? "new-password" : "current-password"}
          maxLength={128}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={passwordError()}
        />
        <Button type="submit" variant="primary" pending={accept.isPending}>
          {t(isNew ? "auth.join" : "auth.accept")}
        </Button>
      </form>
      {!isNew && accounts?.host === "cloud" && (
        <p className="text-muted mt-6 text-pretty">{t("auth.forgotCloud")}</p>
      )}
      <button
        type="button"
        onClick={onDone}
        className="text-muted decoration-control hover:text-ink mt-6 block underline underline-offset-4"
      >
        {t("auth.toSignIn")}
      </button>
    </AuthFrame>
  );
}
