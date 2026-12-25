import { StaffRefusal } from "@repo/staff-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ask, type Answer, type Me, type Question } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Choices } from "../components/choices.tsx";
import { CopyButton } from "../components/copy-button.tsx";
import { Dialog, DialogActions, FormDialog } from "../components/dialog.tsx";
import { controlClass, TextField } from "../components/field.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { nameDay } from "../format/dates.ts";
import { useClock } from "../shell/site.ts";

export type Role = Me["role"];
export type Link = Answer<"staff.make_password_link">;

const roles = ["owner", "manager", "editor", "helper"] as const satisfies readonly Role[];

export function RoleChoices({ value, onChange }: { value: Role; onChange: (role: Role) => void }) {
  const { t } = useTranslation();
  return (
    <Choices
      label={t("team.whatCanTheyDo")}
      value={value}
      onChange={onChange}
      options={roles.map((role) => ({
        value: role,
        label: t(`roles.${role}.name`),
        help: t(`roles.${role}.help`),
      }))}
    />
  );
}

interface InviteDialogProps {
  /** An invitation that ran out or got lost. */
  again?: Question<"staff.invite"> | undefined;
  onClose: () => void;
}

export function InviteDialog({ again, onClose }: InviteDialogProps) {
  const { t } = useTranslation();
  const explain = useExplain();
  const client = useQueryClient();
  const [email, setEmail] = useState(again?.email ?? "");
  const [role, setRole] = useState<Role>(again?.role ?? "helper");
  const [tried, setTried] = useState(false);
  const invite = useMutation({
    mutationFn: () => api.call("staff.invite", { email, role }),
    onSuccess: async ({ emailed }) => {
      await client.invalidateQueries({ queryKey: ask("staff.list", {}).queryKey });
      if (!emailed) return;
      toasts.add({ title: t("team.sent", { email }) });
      onClose();
    },
  });

  if (invite.data && !invite.data.emailed)
    return (
      <LinkDialog
        link={invite.data}
        title={t("team.linkTitle", { email })}
        help={t("team.linkHelp")}
        onClose={onClose}
      />
    );
  const refusal = invite.error instanceof StaffRefusal ? invite.error : undefined;
  const isAboutEmail = refusal?.fields.includes("email") ?? false;
  const emailProblem = isAboutEmail
    ? t(refusal?.code === "duplicate" ? "team.already" : "team.emailWrong")
    : undefined;
  return (
    <FormDialog
      title={t("team.inviteTitle")}
      action={t("team.sendInvitation")}
      pending={invite.isPending}
      problem={invite.error && !isAboutEmail ? explain(invite.error) : undefined}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (email.trim()) invite.mutate();
      }}
    >
      <TextField
        label={t("team.theirEmail")}
        type="email"
        autoComplete="off"
        value={email}
        onChange={({ target }) => {
          setEmail(target.value);
          invite.reset();
        }}
        error={tried && !email.trim() ? t("signIn.emailMissing") : emailProblem}
      />
      <RoleChoices value={role} onChange={setRole} />
    </FormDialog>
  );
}

interface LinkDialogProps {
  link: Link;
  title: string;
  help: string;
  onClose: () => void;
}

/** A link for the owner to pass on, on a site that sends no emails. Pakshi never shows it again. */
export function LinkDialog({ link, title, help, onClose }: LinkDialogProps) {
  const { t } = useTranslation();
  const clock = useClock();
  return (
    <Dialog open modal="form" title={title} description={help} onClose={onClose}>
      <input
        readOnly
        aria-label={t("team.link")}
        value={link.url}
        onFocus={({ target }) => target.select()}
        className={`${controlClass} mt-5`}
      />
      <p className="text-muted mt-2 text-sm">
        {t("team.linkUntil", { day: nameDay(link.expiresAt, clock) })}
      </p>
      <DialogActions>
        <Button onClick={onClose}>{t("common.done")}</Button>
        <CopyButton text={link.url} label={t("team.copyLink")} />
      </DialogActions>
    </Dialog>
  );
}
