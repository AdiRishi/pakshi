import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ellipsis, KeyRound, Trash2, UserCog, UserPlus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ask, type Answer } from "../api.ts";
import { Button, IconButton } from "../components/button.tsx";
import { FormDialog } from "../components/dialog.tsx";
import { Menu, MenuItem, MenuSeparator } from "../components/menu.tsx";
import { Loading, LoadFailed } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { nameDay } from "../format/dates.ts";
import { Page } from "../layout/page.tsx";
import { useMe } from "../shell/me.ts";
import { useClock } from "../shell/site.ts";
import { InviteDialog, LinkDialog, RoleChoices, type Link } from "./invite-dialog.tsx";

const teamQuery = ask("staff.list", {});
type Team = Answer<"staff.list">;
type Member = Team["members"][number];
type Invitation = Team["invitations"][number];

type Open =
  | { kind: "invite"; again?: Invitation }
  | { kind: "role" | "remove"; member: Member }
  | { kind: "cancel"; invitation: Invitation }
  | { kind: "link"; link: Link; name: string };

export function TeamPage() {
  const { t } = useTranslation();
  const team = useQuery(teamQuery);
  const [open, setOpen] = useState<Open>();
  const close = () => setOpen(undefined);

  return (
    <Page
      title={t("menu.team")}
      width="text"
      actions={
        <Button
          variant="primary"
          icon={<UserPlus aria-hidden />}
          onClick={() => setOpen({ kind: "invite" })}
        >
          {t("team.invite")}
        </Button>
      }
    >
      {team.data && <Members team={team.data} onOpen={setOpen} />}
      {team.isPending && <Loading rows={3} />}
      {team.isLoadingError && <LoadFailed error={team.error} retry={() => team.refetch()} />}
      {open?.kind === "invite" && (
        <InviteDialog
          again={open.again && { email: open.again.email, role: open.again.role.id }}
          onClose={close}
        />
      )}
      {open?.kind === "role" && <RoleDialog member={open.member} onClose={close} />}
      {open?.kind === "remove" && <RemoveDialog member={open.member} onClose={close} />}
      {open?.kind === "cancel" && <CancelDialog invitation={open.invitation} onClose={close} />}
      {open?.kind === "link" && (
        <LinkDialog
          link={open.link}
          title={t("team.passwordLinkTitle", { name: open.name })}
          help={t("team.passwordLinkHelp")}
          onClose={close}
        />
      )}
    </Page>
  );
}

function Members({ team, onOpen }: { team: Team; onOpen: (open: Open) => void }) {
  const { t } = useTranslation();
  const me = useMe();
  const clock = useClock();
  const explain = useExplain();
  const makeLink = useMutation({
    mutationFn: ({ id }: Member) => api.call("staff.make_password_link", { id }),
    onSuccess: (link, { name }) => onOpen({ kind: "link", link, name }),
    onError: (error) => toasts.add({ type: "error", title: explain(error) }),
  });
  return (
    <ul className="divide-line border-line divide-y border-y">
      {team.members.map((member) => (
        <li key={member.id} className="flex items-center gap-3 py-3.5">
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">
              {member.name}
              {member.id === me.id && (
                <span className="text-muted-foreground font-normal"> {t("team.you")}</span>
              )}
            </p>
            <p className="text-muted-foreground truncate text-sm">{member.email}</p>
          </div>
          <p>{member.role.label}</p>
          {member.id === me.id ? (
            <span className="w-11 lg:w-9" />
          ) : (
            <Menu
              align="end"
              trigger={
                <IconButton label={t("team.more", { name: member.name })}>
                  <Ellipsis aria-hidden />
                </IconButton>
              }
            >
              <MenuItem onClick={() => onOpen({ kind: "role", member })}>
                <UserCog aria-hidden />
                {t("team.changeRole")}
              </MenuItem>
              <MenuItem onClick={() => makeLink.mutate(member)}>
                <KeyRound aria-hidden />
                {t("team.passwordLink")}
              </MenuItem>
              <MenuSeparator />
              <MenuItem onClick={() => onOpen({ kind: "remove", member })}>
                <Trash2 aria-hidden />
                {t("team.remove")}
              </MenuItem>
            </Menu>
          )}
        </li>
      ))}
      {team.invitations.map((invitation) => (
        <li key={invitation.id} className="flex items-center gap-3 py-3.5">
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{invitation.email}</p>
            <p className="text-muted-foreground text-sm">
              {t("team.invited", { day: nameDay(invitation.expiresAt, clock) })}
            </p>
          </div>
          <p>{invitation.role.label}</p>
          <Menu
            align="end"
            trigger={
              <IconButton label={t("team.more", { name: invitation.email })}>
                <Ellipsis aria-hidden />
              </IconButton>
            }
          >
            <MenuItem onClick={() => onOpen({ kind: "invite", again: invitation })}>
              <UserPlus aria-hidden />
              {t("team.inviteAgain")}
            </MenuItem>
            <MenuItem onClick={() => onOpen({ kind: "cancel", invitation })}>
              <Trash2 aria-hidden />
              {t("team.cancelInvitation")}
            </MenuItem>
          </Menu>
        </li>
      ))}
    </ul>
  );
}

/** Changes the team and shows it again. */
function useTeamChange<Input>(
  change: (input: Input) => Promise<void>,
  { done, onClose }: { done: string; onClose: () => void },
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: teamQuery.queryKey });
      toasts.add({ title: done });
      onClose();
    },
  });
}

function RoleDialog({ member, onClose }: { member: Member; onClose: () => void }) {
  const { t } = useTranslation();
  const explain = useExplain();
  const [role, setRole] = useState(member.role.id);
  const save = useTeamChange(() => api.call("staff.change_role", { id: member.id, role }), {
    done: t("common.saved"),
    onClose,
  });
  return (
    <FormDialog
      title={t("team.roleOf", { name: member.name })}
      action={t("common.save")}
      pending={save.isPending}
      problem={save.error ? explain(save.error) : undefined}
      onClose={onClose}
      onSubmit={() => save.mutate(undefined)}
    >
      <RoleChoices value={role} onChange={setRole} />
    </FormDialog>
  );
}

function RemoveDialog({ member, onClose }: { member: Member; onClose: () => void }) {
  const { t } = useTranslation();
  const explain = useExplain();
  const { name, id } = member;
  const remove = useTeamChange(() => api.call("staff.remove", { id }), {
    done: t("team.removed", { name }),
    onClose,
  });
  return (
    <FormDialog
      title={t("team.removeTitle", { name })}
      description={t("team.removeHelp")}
      action={t("team.remove")}
      danger
      pending={remove.isPending}
      problem={remove.error ? explain(remove.error) : undefined}
      onClose={onClose}
      onSubmit={() => remove.mutate(undefined)}
    />
  );
}

function CancelDialog({
  invitation: { id, email },
  onClose,
}: {
  invitation: Invitation;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const explain = useExplain();
  const cancel = useTeamChange(() => api.call("staff.cancel_invitation", { id }), {
    done: t("team.invitationCancelled"),
    onClose,
  });
  return (
    <FormDialog
      title={t("team.cancelTitle", { email })}
      description={t("team.cancelHelp")}
      action={t("team.cancelInvitation")}
      danger
      pending={cancel.isPending}
      problem={cancel.error ? explain(cancel.error) : undefined}
      onClose={onClose}
      onSubmit={() => cancel.mutate(undefined)}
    />
  );
}
