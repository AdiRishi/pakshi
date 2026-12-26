import {
  type Column,
  DataTable,
  FormDialog,
  type ListView,
  openView,
  RadioField,
  type SavedView,
  SelectField,
  TextField,
  useForm,
} from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { UserPlus } from "lucide-react";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { inviteAnybody, type openPeople } from "../../pages/people";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { orRefuseForm } from "../use-do";
import { PeopleTabs } from "./tabs";
import { words } from "./words";

const route = getRouteApi("/_app/people/");
type Person = Awaited<ReturnType<typeof openPeople>>["people"][number];

export function People() {
  const text = useWords(words);
  const { id: me, hasTeams } = useMe();
  const { people, domains, hasGoogle, teams } = route.useLoaderData();
  const [isInviting, setIsInviting] = useState(false);
  const [view, setView] = useState<ListView>(() => openView({ id: "all", name: "", view: {} }));
  const isOutsider = ({ email }: Person) => !domains.some((domain) => email.endsWith(`@${domain}`));
  const isNew = ({ teams, isAdministrator }: Person) => !teams.length && !isAdministrator;

  // An organization has some hundred people at most, so all of them are here.
  const typed = view.search.trim().toLowerCase();
  const rows = people.filter(
    (person) =>
      (view.id !== "new" || isNew(person)) &&
      (view.id !== "outside" || isOutsider(person)) &&
      `${person.name ?? ""} ${person.email}`.toLowerCase().includes(typed),
  );
  const views: readonly SavedView[] = [
    { id: "all", name: text.all, view: {} },
    {
      id: "new",
      name: text.newOnes,
      view: {},
      count: people.filter(isNew).length,
      empty: { title: text.newOnesEmpty },
    },
    { id: "outside", name: text.outsiders, view: {}, empty: { title: text.outsidersEmpty } },
  ];
  const columns: readonly Column<Person>[] = [
    { name: "email", label: text.email, onPhone: "below", cell: ({ email }) => email },
    {
      name: "role",
      label: text.role,
      onPhone: "below",
      isText: true,
      cell: ({ isAdministrator, teams }) =>
        [
          ...(isAdministrator ? [text.roles.administrator] : []),
          ...teams.map(({ name, role }) =>
            hasTeams ? `${name} (${text.roles[role].toLowerCase()})` : text.roles[role],
          ),
        ].join(", ") || text.noTeam,
    },
    {
      name: "outsider",
      label: text.outsider,
      onPhone: "hidden",
      cell: (person) => isOutsider(person) && text.outsider,
    },
  ];
  const { run } = useAction(inviteAnybody);
  const form = useForm<{
    email: string;
    team: string | null;
    role: "developer" | "lead" | "administrator" | null;
  }>({
    saved: {
      email: "",
      team: teams.length === 1 ? (teams[0]?.id ?? null) : null,
      role: "developer",
    },
    required: ["email", "role"],
    save: async ({ email, team, role }) =>
      orRefuseForm(run)({ email: email.trim(), team, role: role ?? "developer" }),
  });
  return (
    <Page
      title={text.people}
      facts={`${text.rules(domains.join(", "))} ${hasGoogle ? text.withGoogle : ""}`}
      mainAction={{
        label: text.invite,
        icon: <UserPlus aria-hidden />,
        onAction: () => setIsInviting(true),
      }}
      tabs={<PeopleTabs />}
    >
      <DataTable
        label={text.people}
        rows={rows}
        total={rows.length}
        title={{
          name: "name",
          label: text.name,
          textOf: ({ id, name, email }) => `${name ?? email}${id === me ? ` (${text.you})` : ""}`,
          linkTo: ({ id }) => <Link to="/people/$id" params={{ id }} />,
        }}
        columns={columns}
        search={text.search}
        view={view}
        onView={setView}
        views={views}
        empty={{ title: text.newOnesEmpty }}
      />
      <FormDialog
        form={form}
        title={text.invite}
        submit={text.send}
        done={text.invited}
        isOpen={isInviting}
        onOpenChange={setIsInviting}
        needsPerson={{ kind: "allow", consequence: text.inviteWhy }}
      >
        <TextField label={text.address} type="email" {...form.field("email")} />
        {hasTeams && (
          <SelectField
            label={text.team}
            hint={text.noTeamYet}
            choices={teams.map(({ id, name }) => ({ value: id, label: name }))}
            {...form.field("team")}
          />
        )}
        <RadioField
          label={text.roleThere}
          choices={(["developer", "lead", "administrator"] as const).map((value) => ({
            value,
            label: text.roles[value],
            hint: text.roleHints[value],
          }))}
          {...form.field("role")}
        />
      </FormDialog>
    </Page>
  );
}
