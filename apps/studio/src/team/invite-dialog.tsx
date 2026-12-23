import { StaffError, type Permission } from "@pakshi/staff";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";
import { regexes } from "zod/mini";

import { api, describeError, teamQuery } from "../api.ts";
import { Button } from "../components/button.tsx";
import { useCopy } from "../components/copy-button.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { TextField } from "../components/field.tsx";
import { Alert } from "../components/states.tsx";
import { PermissionFields } from "./permission-fields.tsx";

interface Issued {
  email: string;
  link: string;
}

export function InviteDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [issued, setIssued] = useState<Issued>();
  if (issued) return <LinkDialog issued={issued} onClose={onClose} />;
  return (
    <Dialog open onClose={onClose} title={t("team.inviteTitle")} description={t("team.inviteHelp")}>
      <InviteForm onClose={onClose} onIssued={setIssued} />
    </Dialog>
  );
}

interface InviteFormProps {
  onClose: () => void;
  onIssued: (issued: Issued) => void;
}

function InviteForm({ onClose, onIssued }: InviteFormProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [email, setEmail] = useState("");
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const validEmail = email.trim().length <= 254 && regexes.email.test(email.trim());
  const invite = useMutation({
    mutationFn: (input: { email: string; permissions: Permission[] }) => api.invite(input),
    onSuccess: ({ token }, input) => {
      onIssued({
        email: input.email,
        link: `${location.origin}${location.pathname}?access#invite=${encodeURIComponent(token)}`,
      });
      return client.invalidateQueries({ queryKey: teamQuery.queryKey });
    },
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (validEmail && permissions.length) {
      invite.mutate({ email: email.trim(), permissions });
    }
  }

  function failure(error: Error) {
    return error instanceof StaffError && error.status === 409
      ? t("team.exists")
      : describeError(t, error);
  }

  return (
    <form noValidate onSubmit={submit} className="mt-5 grid gap-5">
      {invite.isError && <Alert>{failure(invite.error)}</Alert>}
      <TextField
        label={t("team.email")}
        type="email"
        autoComplete="off"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={submitted && !validEmail ? t("team.emailInvalid") : undefined}
      />
      <PermissionFields
        value={permissions}
        onChange={setPermissions}
        error={submitted && !permissions.length ? t("team.accessRequired") : undefined}
      />
      <DialogActions>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button type="submit" variant="primary" pending={invite.isPending}>
          {t("team.create")}
        </Button>
      </DialogActions>
    </form>
  );
}

function LinkDialog({ issued, onClose }: { issued: Issued; onClose: () => void }) {
  const { t } = useTranslation();
  const { copied, copy } = useCopy(issued.link);
  return (
    <Dialog
      open
      modal="alert"
      onClose={onClose}
      title={t("team.linkTitle", { email: issued.email })}
      description={t("team.linkHelp")}
    >
      <output className="sr-only">{copied && t("common.copied")}</output>
      <div className="mt-5">
        <TextField
          label={t("team.link")}
          readOnly
          value={issued.link}
          onFocus={(event) => event.target.select()}
        />
      </div>
      <DialogActions>
        <Button onClick={onClose}>{t("team.done")}</Button>
        <Button
          variant="primary"
          icon={copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          onClick={copy}
        >
          {t(copied ? "common.copied" : "team.copyLink")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
