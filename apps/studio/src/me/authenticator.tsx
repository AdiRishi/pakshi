import { StaffRefusal } from "@repo/staff-client";
import {
  Button,
  CopyButton,
  Dialog,
  FormDialog,
  PasswordField,
  TextField,
  useForm,
} from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { renderSVG } from "uqr";

import { api, meQuery, type Answer } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { words } from "./words.ts";

interface DialogProps {
  onClose: () => void;
}

const closing = (onClose: () => void) => ({
  isOpen: true,
  onOpenChange: (isOpen: boolean) => {
    if (!isOpen) onClose();
  },
});

interface AskPasswordProps<Value> extends DialogProps {
  title: string;
  description: string;
  hint?: string;
  submit: string;
  done?: string;
  run: (password: string) => Promise<Value>;
  onDone: (value: Value) => void | Promise<void>;
}

/** Asks for the password first, because somebody else may be sitting at an open computer. */
function AskPassword<Value>({ hint, run, onDone, onClose, ...dialog }: AskPasswordProps<Value>) {
  const text = useWords(words);
  const form = useForm({
    saved: { password: "" },
    required: ["password"],
    save: async ({ password }) => {
      try {
        await onDone(await run(password));
        return undefined;
      } catch (error) {
        if (error instanceof StaffRefusal && error.fields.includes("password")) {
          return { mistakes: { password: error.message } };
        }
        throw error;
      }
    },
  });
  return (
    <FormDialog {...dialog} {...closing(onClose)} form={form}>
      <PasswordField
        label={text.currentPassword}
        hint={hint}
        autoComplete="current-password"
        {...form.field("password")}
      />
    </FormDialog>
  );
}

function useRefreshMe() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: meQuery.queryKey });
}

export function ConnectAuthenticator({ onClose }: DialogProps) {
  const text = useWords(words);
  const refresh = useRefreshMe();
  const [secret, setSecret] = useState<Answer<"staff.connect_authenticator">>();
  if (secret) return <ScanSecret secret={secret} onClose={onClose} />;
  return (
    <AskPassword
      title={text.connectApp}
      description={text.connectWhy}
      submit={text.next}
      run={async (password) => {
        try {
          return await api.call("staff.connect_authenticator", { password });
        } catch (error) {
          // They have connected it in another window meanwhile.
          if (error instanceof StaffRefusal && error.code === "duplicate") return null;
          throw error;
        }
      }}
      onDone={async (made) => {
        if (made) setSecret(made);
        else {
          await refresh();
          onClose();
        }
      }}
      onClose={onClose}
    />
  );
}

interface ScanSecretProps extends DialogProps {
  onConfirm?: (code: string) => Promise<void>;
  secret: Answer<"staff.connect_authenticator">;
}

export function ScanSecret({
  secret: { address, recoveryCodes },
  onClose,
  onConfirm,
}: ScanSecretProps) {
  const text = useWords(words);
  const refresh = useRefreshMe();
  const [isConnected, setIsConnected] = useState(false);
  const form = useForm({
    saved: { code: "" },
    required: ["code"],
    save: async ({ code }) => {
      if (onConfirm) await onConfirm(code);
      else {
        await api.call("staff.confirm_authenticator", { code });
        await refresh();
      }
      setIsConnected(true);
    },
  });
  if (isConnected) return <RecoveryCodes codes={recoveryCodes} onClose={onClose} />;
  const key = new URL(address).searchParams.get("secret") ?? "";
  return (
    <FormDialog
      {...closing(onClose)}
      form={form}
      title={text.scan}
      description={text.scanWhy}
      submit={text.connect}
    >
      <div className="flex flex-wrap items-center gap-5">
        <img
          alt={text.qrCode}
          src={`data:image/svg+xml,${encodeURIComponent(renderSVG(address, { border: 2 }))}`}
          className="size-44 bg-white"
        />
        <div className="min-w-40 flex-1">
          <p className="text-muted-foreground text-pretty">{text.keyHint}</p>
          <div className="mt-1 flex items-start gap-1">
            <bdi className="min-w-0 flex-1 font-semibold wrap-anywhere">
              {key.replaceAll(/(.{4})/gu, "$1 ")}
            </bdi>
            <CopyButton text={key} label={text.copyKey} />
          </div>
        </div>
      </div>
      <TextField label={text.code} autoComplete="one-time-code" {...form.field("code")} />
    </FormDialog>
  );
}

function RecoveryCodes({ codes, onClose }: DialogProps & { codes: readonly string[] }) {
  const text = useWords(words);
  return (
    <Dialog
      {...closing(onClose)}
      canClose={false}
      title={text.keepCodes}
      description={text.keepCodesWhy}
    >
      <ul
        data-agent-secret
        className="bg-muted grid grid-cols-2 gap-x-6 gap-y-1.5 p-4 font-semibold"
      >
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex justify-end gap-2">
        <CopyButton text={codes.join("\n")} label={text.copyCodes} />
        <Button variant="solid" label={text.codesKept} onAction={onClose} />
      </div>
    </Dialog>
  );
}

export function RenewCodes({ onClose }: DialogProps) {
  const text = useWords(words);
  const [codes, setCodes] = useState<readonly string[]>();
  if (codes) return <RecoveryCodes codes={codes} onClose={onClose} />;
  return (
    <AskPassword
      title={text.newCodes}
      description={text.newCodesWhy}
      hint={text.verifyHint}
      submit={text.newCodes}
      run={(password) => api.call("staff.renew_recovery_codes", { password })}
      onDone={({ recoveryCodes }) => setCodes(recoveryCodes)}
      onClose={onClose}
    />
  );
}

export function DisconnectAuthenticator({ onClose }: DialogProps) {
  const text = useWords(words);
  const refresh = useRefreshMe();
  return (
    <AskPassword
      title={text.disconnectApp}
      description={text.disconnectWhy}
      hint={text.verifyHint}
      submit={text.disconnect}
      done={text.disconnected}
      run={(password) => api.call("staff.disconnect_authenticator", { password })}
      onDone={async () => {
        await refresh();
      }}
      onClose={onClose}
    />
  );
}
