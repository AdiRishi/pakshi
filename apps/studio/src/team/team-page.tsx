import { StaffError, type Invitation, type Member } from "@pakshi/staff";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, UserPlus, X } from "lucide-react";
import { useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { accountsQuery, api, can, describeError, sessionQuery, teamQuery } from "../api.ts";
import { Avatar } from "../components/avatar.tsx";
import { Button, IconButton } from "../components/button.tsx";
import { ConfirmDialog } from "../components/confirm-dialog.tsx";
import { Dialog, DialogActions } from "../components/dialog.tsx";
import { PasswordField } from "../components/field.tsx";
import { keepFocus } from "../components/keep-focus.ts";
import { Alert, Loading, LoadFailed } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { formatRelative } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { useSession } from "../session.ts";
import { InviteDialog } from "./invite-dialog.tsx";
import { PermissionFields, usePermissionText } from "./permission-fields.tsx";

export function TeamPage() {
  const { t } = useTranslation();
  const team = useQuery(teamQuery);
  const { data: accounts } = useQuery(accountsQuery);
  const { owner } = useSession();
  const [inviting, setInviting] = useState(false);

  return (
    <div className="h-full overflow-y-auto">
      <title>{t("team.title")}</title>
      <div className="mx-auto max-w-3xl px-5 py-6 lg:px-8 lg:py-10">
        <header className="flex items-center justify-between gap-4">
          <h1 className="text-xl">{t("team.title")}</h1>
          <Button
            variant="primary"
            icon={<UserPlus aria-hidden />}
            onClick={() => setInviting(true)}
          >
            {t("team.invite")}
          </Button>
        </header>
        {owner && accounts?.host === "cloud" && (
          <p className="text-muted mt-3 text-pretty">{t("team.ownerOnCloud")}</p>
        )}
        {team.isPending && <Loading rows={3} />}
        {team.isError && !team.data && (
          <LoadFailed error={team.error} retry={() => team.refetch()} />
        )}
        {team.data && (
          <>
            <ul aria-label={t("team.members")} className="divide-line mt-6 divide-y">
              {team.data.members.map((member) => (
                <MemberRow key={member.id} member={member} />
              ))}
            </ul>
            {team.data.invitations.length > 0 && (
              <section className="mt-10">
                <h2 className="text-base">{t("team.invitations")}</h2>
                <ul className="divide-line mt-2 divide-y">
                  {team.data.invitations.map((invitation) => (
                    <InvitationRow key={invitation.id} invitation={invitation} />
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
      {inviting && <InviteDialog onClose={() => setInviting(false)} />}
    </div>
  );
}

/** Runs a change to the team, then confirms it and reloads the list. */
function useTeamChange<Input>(change: (input: Input) => Promise<void>, onDone: () => void) {
  const { t } = useTranslation();
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSuccess: onDone,
    onError: (error) =>
      toasts.add({
        type: "error",
        title: t("team.actionFailed"),
        description: describeError(t, error),
      }),
    onSettled: () => client.invalidateQueries({ queryKey: teamQuery.queryKey }),
  });
}

function Access({ permissions }: { permissions: readonly string[] }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const describe = usePermissionText();
  if (!permissions.length) return t("team.noAccess");
  const names = permissions.map((permission) => describe(permission).label);
  return new Intl.ListFormat(locale, { type: "unit", style: "short" }).format(names);
}

function MemberRow({ member }: { member: Member }) {
  const { t } = useTranslation();
  const session = useSession();
  const [editing, setEditing] = useState(false);
  const self = member.id === session.id;
  // The server refuses changes to the owner and to anyone with permissions the actor lacks.
  const editable =
    !self && !member.owner && member.permissions.every((permission) => can(session, permission));

  return (
    <li ref={keepFocus} className="flex items-start gap-3 py-4">
      <Avatar name={member.name} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium wrap-anywhere">{member.name}</span>
          {self && <span className="text-muted">{t("team.you")}</span>}
          {member.owner && <span className="text-muted">{t("team.owner")}</span>}
        </p>
        <p className="text-muted wrap-anywhere">{member.email}</p>
        <p className="mt-1.5 text-pretty">
          {member.owner ? t("team.ownerAccess") : <Access permissions={member.permissions} />}
        </p>
      </div>
      {editable && (
        <IconButton label={t("team.edit", { name: member.name })} onClick={() => setEditing(true)}>
          <Pencil aria-hidden />
        </IconButton>
      )}
      {editing && <MemberDialog member={member} onClose={() => setEditing(false)} />}
    </li>
  );
}

function MemberDialog({ member, onClose }: { member: Member; onClose: () => void }) {
  const { t } = useTranslation();
  const [permissions, setPermissions] = useState(member.permissions);
  const [step, setStep] = useState<"access" | "remove" | "handOver">("access");
  const { data: accounts } = useQuery(accountsQuery);
  const { owner } = useSession();
  const { name } = member;

  const update = useTeamChange(
    (next: string[]) => api.updateMember(member.id, next),
    () => {
      toasts.add({ title: t("team.saved") });
      onClose();
    },
  );
  const remove = useTeamChange(
    () => api.removeMember(member.id),
    () => {
      toasts.add({ title: t("team.removed", { name }) });
      onClose();
    },
  );

  function submit(event: SubmitEvent) {
    event.preventDefault();
    update.mutate(permissions);
  }

  if (step === "handOver")
    return <HandOver member={member} onClose={onClose} onBack={() => setStep("access")} />;
  if (step === "remove") {
    return (
      <Dialog
        open
        modal="alert"
        onClose={() => setStep("access")}
        title={t("team.removeTitle", { name })}
        description={t("team.removeHelp")}
      >
        <DialogActions>
          <Button onClick={() => setStep("access")}>{t("common.cancel")}</Button>
          <Button variant="danger" pending={remove.isPending} onClick={() => remove.mutate()}>
            {t("team.remove")}
          </Button>
        </DialogActions>
      </Dialog>
    );
  }
  return (
    <Dialog open onClose={onClose} title={t("team.editTitle", { name })} description={member.email}>
      <form onSubmit={submit} className="mt-5">
        <PermissionFields value={permissions} onChange={setPermissions} error={undefined} />
        <div className="border-line -mx-3 mt-5 flex flex-wrap gap-2 border-t pt-3">
          {owner && accounts?.host === "site" && (
            <Button variant="quiet" onClick={() => setStep("handOver")}>
              {t("team.handOver")}
            </Button>
          )}
          <Button variant="quiet" onClick={() => setStep("remove")}>
            {t("team.remove")}
          </Button>
        </div>
        <DialogActions>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="submit" variant="primary" pending={update.isPending}>
            {t("team.save")}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

interface HandOverProps {
  member: Member;
  onClose: () => void;
  onBack: () => void;
}

function HandOver({ member: { id, name }, onClose, onBack }: HandOverProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [password, setPassword] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const handOver = useMutation({
    mutationFn: () => api.handOver(id, password),
    meta: { signIn: true },
    gcTime: 0,
    onSuccess: () => {
      toasts.add({ title: t("team.handedOver", { name }) });
      onClose();
    },
    // The session may have ended, which has the same status as a wrong password.
    onSettled: () =>
      Promise.all(
        [sessionQuery, teamQuery].map(({ queryKey }) => client.invalidateQueries({ queryKey })),
      ),
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (password) handOver.mutate();
  }

  function failure(error: Error) {
    return error instanceof StaffError && error.status === 401
      ? t("password.wrong")
      : describeError(t, error);
  }

  return (
    <Dialog
      open
      modal="alert"
      onClose={onBack}
      title={t("team.handOverTitle", { name })}
      description={t("team.handOverHelp", { name })}
    >
      <form noValidate onSubmit={submit} className="mt-5 grid gap-5">
        {handOver.isError && <Alert>{failure(handOver.error)}</Alert>}
        <PasswordField
          label={t("auth.currentPassword")}
          autoComplete="current-password"
          maxLength={128}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={submitted && !password ? t("auth.passwordRequired") : undefined}
        />
        <DialogActions>
          <Button onClick={onBack}>{t("common.cancel")}</Button>
          <Button type="submit" variant="danger" pending={handOver.isPending}>
            {t("team.handOver")}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function InvitationRow({ invitation }: { invitation: Invitation }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const session = useSession();
  const [confirming, setConfirming] = useState(false);
  const { email, expiresAt, permissions } = invitation;
  const cancel = useTeamChange(
    () => api.cancelInvite(invitation.id),
    () => {
      toasts.add({ title: t("team.invitationCancelled") });
      setConfirming(false);
    },
  );

  return (
    <li ref={keepFocus} className="flex items-start gap-3 py-4">
      <div className="min-w-0 flex-1">
        <p className="font-medium wrap-anywhere">{email}</p>
        <p className="mt-0.5 text-pretty">
          <Access permissions={permissions} />
        </p>
        <p className="text-muted mt-0.5">
          {t("team.expires", { when: formatRelative(expiresAt, locale) })}
        </p>
      </div>
      {permissions.every((permission) => can(session, permission)) && (
        <IconButton label={t("team.cancelInvite")} onClick={() => setConfirming(true)}>
          <X aria-hidden />
        </IconButton>
      )}
      {confirming && (
        <ConfirmDialog
          danger
          title={t("team.cancelInviteTitle", { email })}
          description={t("team.cancelInviteHelp")}
          action={t("team.cancelInvite")}
          dismiss={t("team.keepInvite")}
          pending={cancel.isPending}
          problem={undefined}
          onCancel={() => setConfirming(false)}
          onConfirm={() => cancel.mutate()}
        />
      )}
    </li>
  );
}
