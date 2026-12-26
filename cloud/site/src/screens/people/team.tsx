import {
  type Action,
  type Column,
  DataTable,
  FormDialog,
  openView,
  RadioField,
  TextField,
  useForm,
} from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Pencil, Trash2, UserPlus } from "lucide-react";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { addMember, endTeam, type openTeam, rename, setRole, takeOut } from "../../pages/people";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { orRefuseForm, orSay } from "../use-do";
import { words } from "./words";

const route = getRouteApi("/_app/teams/$id");
type Member = Awaited<ReturnType<typeof openTeam>>["members"][number];
const everybody = { id: "all", name: "", view: {} };
/** Stands for an address that somebody types. */
const other = "other";

export function Team() {
  const team = route.useLoaderData();
  const { id, name, isLead, isAdministrator, members } = team;
  const text = useWords(words);
  const { id: me, hasTeams } = useMe();
  const changing = useAction(setRole);
  const leaving = useAction(takeOut);
  const deleting = useAction(endTeam);
  const [isAdding, setIsAdding] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const nameOf = (member: Member) => member.name ?? member.email;

  const actionsOf = (member: Member): readonly (readonly Action[])[] => {
    const next = member.role === "lead" ? "developer" : "lead";
    const isMe = member.accountId === me;
    const label = next === "lead" ? text.makeLead : text.makeDeveloper;
    const change: Action = {
      label,
      onAction: async () => {
        await orSay(changing.run)({ team: id, id: member.id, role: next });
      },
      asks: {
        kind: "allow",
        question: text.roleAsk(nameOf(member), text.roles[next]),
        consequence: text.roleHints[next],
        confirm: label,
      },
    };
    const leave: Action = {
      label: isMe ? text.leave : text.takeOut,
      onAction: async () => {
        await orSay(leaving.run)({ team: id, id: member.id });
      },
      asks: {
        kind: "delete",
        question: isMe ? text.leaveAsk(name) : text.takeOutAsk(nameOf(member), name),
        consequence: text.takeOutWhy,
        confirm: isMe ? text.leave : text.takeOut,
      },
    };
    return [...(isLead ? [[change]] : []), ...(isLead || isMe ? [[leave]] : [])];
  };
  const columns: readonly Column<Member>[] = [
    { name: "email", label: text.email, onPhone: "below", cell: ({ email }) => email },
    {
      name: "role",
      label: text.roleThere,
      onPhone: "beside",
      cell: ({ role }) => text.roles[role],
    },
  ];
  const naming = useAction(rename);
  const nameForm = useForm({
    saved: { name },
    required: ["name"],
    save: async (next) => orRefuseForm(naming.run)({ id, name: next.name.trim() }),
  });
  const more: readonly (readonly Action[])[] = isAdministrator
    ? [
        [
          {
            label: `${text.rename}…`,
            icon: <Pencil aria-hidden />,
            onAction: () => setIsRenaming(true),
          },
        ],
        [
          {
            label: text.deleteTeam,
            icon: <Trash2 aria-hidden />,
            onAction: async () => {
              await orSay(deleting.run)({ id });
            },
            asks: {
              kind: "delete",
              question: text.deleteTeamAsk(name),
              consequence: text.deleteTeamWhy,
              confirm: text.deleteTeam,
            },
          },
        ],
      ]
    : [];
  return (
    <Page
      title={name}
      facts={text.sites(team.sites)}
      {...(isAdministrator
        ? { back: { label: text.teams, link: <Link to="/people/teams" /> } }
        : hasTeams && { back: { label: text.teams, link: <Link to="/teams" /> } })}
      more={more}
      {...(isLead && {
        mainAction: {
          label: text.addToTeam,
          icon: <UserPlus aria-hidden />,
          onAction: () => setIsAdding(true),
        },
      })}
    >
      <DataTable
        label={text.people}
        rows={members}
        title={{
          name: "name",
          label: text.name,
          textOf: (member) => `${nameOf(member)}${member.accountId === me ? ` (${text.you})` : ""}`,
        }}
        columns={columns}
        actionsOf={actionsOf}
        view={openView(everybody)}
        onView={() => {}}
        views={[everybody]}
        empty={{ title: text.noMembers }}
      />
      {isAdding && <Add onClose={() => setIsAdding(false)} />}
      <FormDialog
        form={nameForm}
        title={text.rename}
        submit={text.rename}
        done={text.renamed}
        isOpen={isRenaming}
        onOpenChange={setIsRenaming}
      >
        <TextField label={text.teamName} maxLength={60} {...nameForm.field("name")} />
      </FormDialog>
    </Page>
  );
}

/** Whoever is new stands there to choose. Everybody else is typed. */
function Add({ onClose }: { readonly onClose: () => void }) {
  const { id, newcomers } = route.useLoaderData();
  const text = useWords(words);
  const { run } = useAction(addMember);
  const form = useForm<{
    who: string | null;
    email: string;
    role: "developer" | "lead" | null;
  }>({
    saved: { who: newcomers.length ? null : other, email: "", role: "developer" },
    required: ({ who }) => ["who", "role", ...(who === other ? (["email"] as const) : [])],
    save: async ({ who, email, role }) => {
      return orRefuseForm(run)({
        team: id,
        email: who === other || who === null ? email.trim() : who,
        role: role ?? "developer",
      });
    },
  });
  return (
    <FormDialog
      form={form}
      title={text.addToTeam}
      submit={text.add}
      done={text.added}
      isOpen
      onOpenChange={onClose}
      needsPerson={{ kind: "allow", consequence: text.addWhy }}
    >
      {newcomers.length > 0 && (
        <RadioField
          label={text.addWho}
          choices={[
            ...newcomers.map(({ email, name }) => ({
              value: email,
              label: name ?? email,
              ...(name !== null && { hint: email }),
            })),
            { value: other, label: text.addOther },
          ]}
          {...form.field("who")}
        />
      )}
      {form.values.who === other && (
        <TextField label={text.address} type="email" {...form.field("email")} />
      )}
      <RadioField
        label={text.roleThere}
        choices={(["developer", "lead"] as const).map((value) => ({
          value,
          label: text.roles[value],
          hint: text.roleHints[value],
        }))}
        {...form.field("role")}
      />
    </FormDialog>
  );
}
