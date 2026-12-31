import { isOpenTo } from "@repo/definition";
import {
  type Column,
  DataTable,
  FormDialog,
  Mark,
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
import { invitationRoles } from "../../people/roles";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { toAddress, toView } from "../frame/list-view";
import { Page } from "../frame/page";
import { orRefuseForm } from "../use-do";
import { PeopleTabs } from "./tabs";
import { words } from "./words";

const route = getRouteApi("/_app/people/");
type Person = Awaited<ReturnType<typeof openPeople>>["people"][number];

export function People() {
  const text = useWords(words);
  const { id: me } = useMe();
  const { people, join, hasGoogle } = route.useLoaderData();
  const [isInviting, setIsInviting] = useState(false);
  const navigate = route.useNavigate();
  const view = toView(route.useSearch(), "all");
  const isOutsider = ({ email }: Person) => !isOpenTo(join, email);
  const isNew = ({ organizations, isAdministrator }: Person) =>
    !organizations.length && !isAdministrator;

  const typed = view.search.trim().toLowerCase();
  const rows = people.filter(
    (person) =>
      (view.id !== "invited" || person.isInvited) &&
      (view.id !== "new" || isNew(person)) &&
      (view.id !== "outside" || isOutsider(person)) &&
      `${person.name ?? ""} ${person.email}`.toLowerCase().includes(typed),
  );
  const views: readonly SavedView[] = [
    { id: "all", name: text.all, view: {} },
    {
      id: "invited",
      name: text.invitedOnes,
      view: {},
      count: people.filter(({ isInvited }) => isInvited).length,
      empty: { title: text.invitedOnesEmpty },
    },
    {
      id: "new",
      name: text.newOnes,
      view: {},
      count: people.filter(isNew).length,
      empty: { title: text.newOnesEmpty },
    },
    ...(join === "anyone"
      ? []
      : [{ id: "outside", name: text.outsiders, view: {}, empty: { title: text.outsidersEmpty } }]),
  ];
  const columns: readonly Column<Person>[] = [
    {
      name: "access",
      label: text.access,
      onPhone: "below",
      isText: true,
      cell: ({ isAdministrator, organizations }) =>
        [
          ...(isAdministrator ? [text.roles.administrator] : []),
          ...organizations.map(({ name, role }) => text.roleIn[role](name)),
        ].join(", ") || <span className="text-muted-foreground">{text.noOrganization}</span>,
    },
    {
      name: "email",
      label: text.email,
      onPhone: "below",
      // Without a name, the address is the title already.
      cell: ({ name, email }) =>
        name !== null && <span className="text-muted-foreground">{email}</span>,
    },
    {
      name: "state",
      label: text.state,
      onPhone: "below",
      cell: (person) => {
        const isFromOutside = isOutsider(person);
        return (
          (person.isInvited || isFromOutside) && (
            <span className="flex flex-wrap gap-x-4">
              {person.isInvited && <Mark tone="waiting">{text.notYet}</Mark>}
              {isFromOutside && <Mark>{text.outsider}</Mark>}
            </span>
          )
        );
      },
    },
  ];
  return (
    <Page
      title={text.people}
      facts={
        join === "anyone"
          ? text.publicRegistration
          : `${text.rules(join.domains)}${hasGoogle ? ` ${text.withGoogle}` : ""}`
      }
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
        onView={(next) => {
          navigate({ search: toAddress(next), replace: true, resetScroll: false }).catch(
            reportError,
          );
        }}
        views={views}
        empty={{ title: text.nobody }}
      />
      {isInviting && <Invite onClose={() => setIsInviting(false)} />}
    </Page>
  );
}

function Invite({ onClose }: { readonly onClose: () => void }) {
  const text = useWords(words);
  const { organizations } = route.useLoaderData();
  const { run } = useAction(inviteAnybody);
  const roles = organizations.length ? invitationRoles : (["none", "administrator"] as const);
  const form = useForm<{
    email: string;
    organization: string | null;
    role: (typeof roles)[number] | null;
  }>({
    saved: {
      email: "",
      organization: organizations.length === 1 ? (organizations[0]?.id ?? null) : null,
      role: roles[0],
    },
    required: ({ role }) => [
      "email",
      "role",
      ...(role === "member" || role === "owner" ? (["organization"] as const) : []),
    ],
    save: async ({ email, organization, role }) =>
      orRefuseForm(run)({ email: email.trim(), organization, role: role ?? "none" }),
  });
  const { role } = form.values;
  return (
    <FormDialog
      form={form}
      title={text.invite}
      submit={text.send}
      done={text.invited}
      isOpen
      onOpenChange={onClose}
      needsPerson={{ kind: "allow", consequence: text.inviteWhy }}
    >
      <TextField label={text.address} type="email" {...form.field("email")} />
      <RadioField
        label={text.roleThere}
        choices={roles.map((value) => ({
          value,
          label: text.roles[value],
          hint: text.roleHints[value],
        }))}
        {...form.field("role")}
      />
      {organizations.length > 1 && (role === "member" || role === "owner") && (
        <SelectField
          label={text.organization}
          choices={organizations.map(({ id, name }) => ({ value: id, label: name }))}
          {...form.field("organization")}
        />
      )}
    </FormDialog>
  );
}
