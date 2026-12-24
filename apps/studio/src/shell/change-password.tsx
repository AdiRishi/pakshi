import { StaffError } from "@pakshi/staff";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { accountsQuery, api, describeError, sessionQuery } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { minimumPassword, PasswordField } from "../components/field.tsx";
import { Alert, LoadFailed } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { useSession } from "../session.ts";

/** Opens once Studio knows how much a new password ends, because the form has to say so. */
export function ChangePassword({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { data, error, refetch } = useQuery(accountsQuery);
  if (data)
    return (
      <Dialog
        open
        modal="form"
        onClose={onClose}
        title={t("password.title")}
        description={t(data.host === "cloud" ? "password.helpCloud" : "password.help")}
      >
        <PasswordForm onClose={onClose} />
      </Dialog>
    );
  return error ? (
    <Dialog open onClose={onClose} title={t("password.title")}>
      <LoadFailed error={error} retry={() => refetch()} />
    </Dialog>
  ) : null;
}

function PasswordForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { email } = useSession();
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const change = useMutation({
    mutationFn: () => api.changePassword({ current, password }),
    meta: { signIn: true },
    gcTime: 0,
    onSuccess: () => {
      toasts.add({ title: t("password.changed") });
      onClose();
    },
    // The session may have ended, which has the same status as a wrong password.
    onError: () => client.invalidateQueries({ queryKey: sessionQuery.queryKey }),
  });
  const tooShort = password.length < minimumPassword;

  function submit(event: SubmitEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (current && !tooShort) change.mutate();
  }

  function failure(error: Error) {
    return error instanceof StaffError && error.status === 401
      ? t("password.wrong")
      : describeError(t, error);
  }

  return (
    <form noValidate onSubmit={submit} className="mt-5 grid gap-5">
      {change.isError && <Alert>{failure(change.error)}</Alert>}
      {/* Password managers look for the name of the account that they save. */}
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <PasswordField
        label={t("auth.currentPassword")}
        autoComplete="current-password"
        maxLength={128}
        value={current}
        onChange={(event) => setCurrent(event.target.value)}
        error={submitted && !current ? t("auth.passwordRequired") : undefined}
      />
      <PasswordField
        label={t("password.new")}
        help={t("auth.passwordRule")}
        autoComplete="new-password"
        maxLength={128}
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        error={submitted && tooShort ? t("auth.passwordRule") : undefined}
      />
      <DialogActions>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button type="submit" variant="primary" pending={change.isPending}>
          {t("password.title")}
        </Button>
      </DialogActions>
    </form>
  );
}
