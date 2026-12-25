import { StaffRefusal } from "@repo/staff-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { renderSVG } from "uqr";

import { api, meQuery, type Answer } from "../api.ts";
import { Button } from "../components/button.tsx";
import { CopyButton } from "../components/copy-button.tsx";
import { Dialog, DialogActions, FormDialog } from "../components/dialog.tsx";
import { PasswordField, TextField } from "../components/field.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";

interface DialogProps {
  onClose: () => void;
}

/** Asks for the password first, because somebody else may be sitting at an open computer. */
function AskPassword<Value>({
  title,
  description,
  action,
  danger = false,
  run,
  onDone,
  onClose,
}: DialogProps & {
  title: string;
  description: string;
  action: string;
  danger?: boolean;
  run: (password: string) => Promise<Value>;
  onDone: (value: Value) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const explain = useExplain();
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);
  const send = useMutation({ mutationFn: () => run(password), onSuccess: onDone });
  const isWrong = send.error instanceof StaffRefusal && send.error.fields.includes("password");
  const problem = isWrong ? t("me.passwordWrong") : undefined;
  return (
    <FormDialog
      title={title}
      description={description}
      action={action}
      danger={danger}
      pending={send.isPending}
      problem={send.error && !isWrong ? explain(send.error) : undefined}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (password) send.mutate();
      }}
    >
      <PasswordField
        label={t("me.currentPassword")}
        autoComplete="current-password"
        value={password}
        onChange={({ target }) => {
          setPassword(target.value);
          send.reset();
        }}
        error={tried && !password ? t("signIn.passwordMissing") : problem}
      />
    </FormDialog>
  );
}

function useRefreshMe() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: meQuery.queryKey });
}

export function ConnectAuthenticator({ onClose }: DialogProps) {
  const { t } = useTranslation();
  const explain = useExplain();
  const refresh = useRefreshMe();
  const [secret, setSecret] = useState<Answer<"staff.connect_authenticator">>();
  const [code, setCode] = useState("");
  const [isConnected, setIsConnected] = useState(false);
  const confirm = useMutation({
    mutationFn: () => api.call("staff.confirm_authenticator", { code }),
    onSuccess: async () => {
      await refresh();
      setIsConnected(true);
    },
  });

  if (!secret)
    return (
      <AskPassword
        title={t("me.connectTitle")}
        description={t("me.connectHelp")}
        action={t("common.next")}
        run={(password) => api.call("staff.connect_authenticator", { password })}
        onDone={setSecret}
        onClose={onClose}
      />
    );
  if (isConnected) return <RecoveryCodes codes={secret.recoveryCodes} onClose={onClose} />;
  const key = new URL(secret.address).searchParams.get("secret") ?? "";
  return (
    <FormDialog
      title={t("me.scanTitle")}
      description={t("me.scanHelp")}
      action={t("me.connect")}
      pending={confirm.isPending}
      onClose={onClose}
      onSubmit={() => {
        if (code.trim()) confirm.mutate();
      }}
    >
      <div className="flex flex-wrap items-center gap-5">
        <img
          alt={t("me.qrCode")}
          src={`data:image/svg+xml,${encodeURIComponent(renderSVG(secret.address, { border: 2 }))}`}
          className="size-44 rounded-xl bg-white"
        />
        <div className="min-w-48 flex-1">
          <p className="text-muted text-sm text-pretty">{t("me.keyHelp")}</p>
          <p className="mt-1 font-medium wrap-anywhere select-all">
            {key.replaceAll(/(.{4})/gu, "$1 ")}
          </p>
        </div>
      </div>
      <TextField
        label={t("signIn.code")}
        autoComplete="one-time-code"
        inputMode="numeric"
        value={code}
        onChange={({ target }) => setCode(target.value)}
        error={
          confirm.error
            ? confirm.error instanceof StaffRefusal && confirm.error.code === "invalid"
              ? t("signIn.codeWrong")
              : explain(confirm.error)
            : undefined
        }
      />
    </FormDialog>
  );
}

function RecoveryCodes({ codes, onClose }: DialogProps & { codes: readonly string[] }) {
  const { t } = useTranslation();
  return (
    <Dialog
      open
      modal="form"
      title={t("me.codesTitle")}
      description={t("me.codesHelp")}
      onClose={onClose}
    >
      <ul className="bg-wash mt-5 grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-xl p-4 font-medium tabular-nums select-all">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <DialogActions>
        <Button onClick={onClose}>{t("me.codesKept")}</Button>
        <CopyButton text={codes.join("\n")} label={t("me.copyCodes")} />
      </DialogActions>
    </Dialog>
  );
}

export function RenewCodes({ onClose }: DialogProps) {
  const { t } = useTranslation();
  const [codes, setCodes] = useState<readonly string[]>();
  if (codes) return <RecoveryCodes codes={codes} onClose={onClose} />;
  return (
    <AskPassword
      title={t("me.newCodes")}
      description={t("me.newCodesHelp")}
      action={t("me.newCodes")}
      run={(password) => api.call("staff.renew_recovery_codes", { password })}
      onDone={({ recoveryCodes }) => setCodes(recoveryCodes)}
      onClose={onClose}
    />
  );
}

export function DisconnectAuthenticator({ onClose }: DialogProps) {
  const { t } = useTranslation();
  const refresh = useRefreshMe();
  return (
    <AskPassword
      title={t("me.disconnectTitle")}
      description={t("me.disconnectHelp")}
      action={t("me.disconnect")}
      danger
      run={(password) => api.call("staff.disconnect_authenticator", { password })}
      onDone={async () => {
        await refresh();
        toasts.add({ title: t("me.disconnected") });
        onClose();
      }}
      onClose={onClose}
    />
  );
}
