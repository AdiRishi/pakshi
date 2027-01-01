import { StaffRefusal } from "@repo/staff-client";
import {
  DataTable,
  Mark,
  Notice,
  openView,
  Page,
  TextLink,
  toast,
  useFormat,
  type Action,
  type Column,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { UserPlus } from "lucide-react";
import { useState } from "react";

import { api } from "../../api.ts";
import { emailStandingQuery } from "../../emails/data.ts";
import { useWords } from "../../i18n/words.ts";
import { SecondStep } from "../../money/second-step.tsx";
import { useHasSecondStep, useMe } from "../../shell/me.ts";
import { useBackToSettings } from "../back.tsx";
import { words as settingsWords } from "../words.ts";
import { words as assignmentWords } from "./assignments/words.ts";
import {
  accessQuery,
  otherOwner,
  ownerRole,
  rolesQuery,
  teamQuery,
  useRefreshTeam,
  type Team,
} from "./data.ts";
import { InviteDialog, LinkDialog, RoleDialog, type NewLink } from "./dialogs.tsx";
import { RecoveryOptions } from "./recovery-options.tsx";
import { ReleaseDialog } from "./release/number-dialog.tsx";
import { words as releaseWords } from "./release/words.ts";
import { replacementWords } from "./replacement-words.ts";
import { ReplacementDialog, type Review } from "./replacement.tsx";
import { words } from "./words.ts";

type Member = Team["members"][number];
type Invitation = Team["invitations"][number];

type Open =
  | { kind: "invite"; again?: Invitation }
  | { kind: "role"; member: Member }
  | ({ kind: "replace" } & Review)
  | { kind: "release" }
  | ({ kind: "link" } & NewLink);

/** Somebody who is here, or who was invited. */
type Row = Pick<Member, "id" | "email" | "role"> &
  ({ readonly member: Member } | { readonly invitation: Invitation });

const all = { id: "all", name: "", view: {} };

/** Who works on the site, and what each of them can do. */
export function TeamPage() {
  const text = useWords(words);
  const replacement = useWords(replacementWords);
  const client = useQueryClient();
  const { nobodyGets, nobodyGetsWhy, yourAccount } = useWords(settingsWords);
  const { choose } = useWords(releaseWords);
  const { assignments } = useWords(assignmentWords);
  const { momentInside } = useFormat();
  const back = useBackToSettings();
  const me = useMe();
  const { invites, recovery } = getRouteApi("/studio/settings/team/").useSearch();
  const query = useQuery({ ...teamQuery, staleTime: 0 });
  const hasSecondStep = useHasSecondStep();
  const email = useQuery({ ...emailStandingQuery, enabled: !me.isLooking });
  const canMakeLink = !me.isLooking && email.isSuccess && email.data.from === null;
  const { data: access } = useQuery({ ...accessQuery(me.id), enabled: !me.isLooking });
  const refresh = useRefreshTeam();
  const [view, setView] = useState(() => openView(all));
  const navigate = useNavigate();
  const other = recovery && !me.isLooking && query.isSuccess && otherOwner(query.data, me.id);
  const [chosen, setOpen] = useState<Open>();
  const [isConnecting, setIsConnecting] = useState(false);
  const open = chosen ?? (invites && ({ kind: "invite" } satisfies Open));
  function close() {
    setOpen(undefined);
    if (invites) navigate({ to: "/settings/team", replace: true }).catch(reportError);
  }

  const claim = query.data?.succession;
  const rows = query.data && [
    ...query.data.members.map((member): Row => ({ ...member, member })),
    ...query.data.invitations.map((invitation): Row => ({ ...invitation, invitation })),
  ];
  const columns: Column<Row>[] = [
    { name: "role", label: text.role, cell: ({ role }) => role.label },
    // Most sites have no records that depend on an assignment.
    ...(access?.directories.length
      ? [
          {
            name: "assignments",
            label: assignments,
            cell: (row: Row) =>
              "member" in row && (
                <TextLink link={<Link to="/settings/team/$id" params={{ id: row.id }} />}>
                  {assignments} <span className="sr-only">{row.member.name}</span>
                </TextLink>
              ),
          },
        ]
      : []),
    {
      name: "email",
      label: text.email,
      cell: (row) =>
        "member" in row ? (
          row.email
        ) : (
          <Mark tone="waiting">
            <span className="text-balance whitespace-normal">
              {(row.invitation.isReplacement ? replacement.pending : text.invited)(
                momentInside(row.invitation.expiresAt),
              )}
            </span>
          </Mark>
        ),
    },
    {
      name: "phoneCode",
      label: text.phoneCode,
      onPhone: "hidden",
      cell: (row) => "member" in row && (row.member.hasAuthenticator ? text.on : text.off),
    },
    {
      name: "getsEmails",
      label: text.getsEmails,
      onPhone: "hidden",
      cell: (row) => "member" in row && (row.member.getsEmails ? text.gets : text.getsNone),
    },
  ];

  const passwordLink = (member: Member): Action => ({
    label: text.passwordLink,
    onAction: async () => {
      if (!hasSecondStep) {
        setIsConnecting(true);
        return;
      }
      const link = await api.call("staff.make_password_link", { id: member.id });
      setOpen({
        kind: "link",
        link,
        title: text.passwordFor(member.name),
        why: text.passwordWhy(member.name, member.hasAuthenticator),
      });
    },
  });
  const replace = (person: Member | Invitation): Action[] => {
    if (me.isLooking || me.role.id !== ownerRole) return [];
    return [
      {
        label: "name" in person ? replacement.replace : replacement.review,
        onAction: async () => {
          try {
            const access = await client.query({ ...accessQuery(person.id), staleTime: 0 });
            const roles = await client.query({ ...rolesQuery, staleTime: 0 });
            setOpen({ kind: "replace", person, access, roles });
          } catch (error) {
            if (error instanceof StaffRefusal) await refresh();
            throw error;
          }
        },
      },
    ];
  };
  const ofMember = (member: Member): readonly (readonly Action[])[] => [
    [
      { label: text.changeRole, onAction: () => setOpen({ kind: "role", member }) },
      ...(canMakeLink ? [passwordLink(member)] : []),
      ...replace(member),
    ],
    [
      {
        label: text.remove,
        onAction: async () => {
          await api.call("staff.remove", { id: member.id });
          toast.success(text.removed(member.name));
          await refresh();
        },
        asks: {
          kind: "delete",
          question: text.removeTitle(member.name),
          consequence: text.removeWhy,
          confirm: text.removeConfirm,
        },
      },
    ],
  ];
  const ofInvitation = (invitation: Invitation): readonly (readonly Action[])[] => [
    [
      ...(invitation.isReplacement
        ? replace(invitation)
        : [
            {
              label: text.inviteAgain,
              onAction: () => setOpen({ kind: "invite", again: invitation }),
            },
          ]),
      {
        label: text.cancelInvitation,
        onAction: async () => {
          await api.call("staff.cancel_invitation", { id: invitation.id });
          toast.success(text.cancelled);
          await refresh();
        },
        asks: {
          kind: "delete",
          question: text.cancelTitle(invitation.email),
          consequence: invitation.isReplacement ? replacement.cancel : text.cancelWhy,
          confirm: text.cancelConfirm,
        },
      },
    ],
  ];

  const isRequired = query.data?.isAppRequired ?? false;
  const without = query.data?.members.filter(({ hasAuthenticator }) => !hasAuthenticator) ?? [];
  const requireApp = async (next: boolean) => {
    await api.call("staff.require_app", { isRequired: next });
    toast.success(next ? text.appRequired : text.appFree);
    await refresh();
  };
  const appForAll: Action = isRequired
    ? {
        label: text.freeApp,
        onAction: () => requireApp(false),
        asks: {
          kind: "allow",
          question: text.freeAppTitle,
          consequence: text.freeAppWhy,
          confirm: text.freeApp,
        },
      }
    : {
        label: text.requireApp,
        onAction: () => requireApp(true),
        asks: {
          kind: "allow",
          question: text.requireAppTitle,
          consequence: [
            text.requireAppWhy,
            without.length > 0 && text.without(without.map(({ name }) => name)),
          ]
            .filter(Boolean)
            .join(" "),
          confirm: text.requireAppConfirm,
        },
      };

  return (
    <Page
      title={text.team}
      back={back}
      {...(isRequired && { facts: text.appRequired })}
      actions={
        me.isLooking ? [] : [{ label: choose, onAction: () => setOpen({ kind: "release" }) }]
      }
      more={query.data ? [[appForAll]] : []}
      mainAction={{
        label: text.invite,
        icon: <UserPlus aria-hidden />,
        onAction: () => navigate({ to: "/settings/team", search: { invites: true } }),
      }}
    >
      {claim && !me.isLooking && (
        <Notice
          tone="waiting"
          title={text.succession(claim.email)}
          actions={
            claim.frozen
              ? []
              : [
                  {
                    label: text.object,
                    onAction: async () => {
                      await api.call("staff.object_to_succession", { id: claim.id });
                      await refresh();
                    },
                    asks: {
                      kind: "allow",
                      question: text.object,
                      consequence: text.stopClaim,
                      confirm: text.object,
                    },
                  },
                ]
          }
        >
          {claim.frozen ? text.frozen : text.reviewClaim}
        </Notice>
      )}
      {other && <RecoveryOptions other={other} />}
      {query.data && !query.data.members.some(({ getsEmails }) => getsEmails) && (
        <Notice
          tone="waiting"
          title={nobodyGets}
          actions={[{ label: yourAccount, link: <Link to="/me" /> }]}
        >
          {nobodyGetsWhy}
        </Notice>
      )}
      <DataTable
        label={text.team}
        rows={rows}
        title={{
          name: "name",
          label: text.name,
          textOf: (row) => {
            if ("invitation" in row) return row.email;
            const { id, name } = row.member;
            return id === me.id ? text.you(name) : name;
          },
        }}
        columns={columns}
        actionsOf={(row) => {
          if ("invitation" in row) return ofInvitation(row.invitation);
          // Nobody can lock themselves out.
          return row.id === me.id ? [] : ofMember(row.member);
        }}
        view={view}
        onView={setView}
        views={[all]}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
        empty={{ title: text.nobody }}
      />
      {open?.kind === "invite" && (
        <InviteDialog
          email={open.again?.email ?? ""}
          role={open.again?.role.id ?? (invites === ownerRole ? ownerRole : null)}
          onLink={(link) => setOpen({ kind: "link", ...link })}
          onClose={close}
        />
      )}
      {open?.kind === "replace" && (
        <SecondStep onClose={close}>
          <ReplacementDialog
            {...open}
            onClose={close}
            onLink={(link) => setOpen({ kind: "link", ...link })}
          />
        </SecondStep>
      )}
      {open?.kind === "role" && <RoleDialog member={open.member} onClose={close} />}
      {open?.kind === "release" && <ReleaseDialog onClose={close} />}
      {isConnecting && <SecondStep onClose={() => setIsConnecting(false)}>{null}</SecondStep>}
      {open?.kind === "link" && <LinkDialog {...open} onClose={close} />}
    </Page>
  );
}
