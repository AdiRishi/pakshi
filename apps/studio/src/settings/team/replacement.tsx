import { StaffRefusal } from "@repo/staff-client";
import {
  Button,
  CheckField,
  FormDialog,
  GroupField,
  Notice,
  SelectField,
  TextField,
  toast,
  useForm,
} from "@repo/ui";
import { useState } from "react";

import { api, type Question } from "../../api.ts";
import { titleIn, useTitleOf } from "../../fields/describe.ts";
import { useWords } from "../../i18n/words.ts";
import { AssignmentsPanel } from "./assignments/panel.tsx";
import { roleNameIn, useCollectionName } from "./assignments/rights.tsx";
import { words as assignmentWords } from "./assignments/words.ts";
import { ownerRole, useRefreshTeam, type Access, type Roles, type Team } from "./data.ts";
import { useInvitationDelivery, type NewLink } from "./dialogs.tsx";
import { recoveryWords } from "./recovery-words.ts";
import { replacementWords } from "./replacement-words.ts";
import { words } from "./words.ts";

type Person = Team["members"][number] | Team["invitations"][number];

export interface Review {
  person: Person;
  access: Access;
  roles: Roles;
}

interface ReplacementProps extends Review {
  onClose: () => void;
  onLink: (link: NewLink) => void;
}

export function ReplacementDialog({ person, access, roles, onClose, onLink }: ReplacementProps) {
  const text = useWords(replacementWords);
  const team = useWords(words);
  const assignments = useWords(assignmentWords);
  const { powers } = useWords(recoveryWords);
  const nameOf = useCollectionName();
  const titleOf = useTitleOf();
  const roleName = roleNameIn(roles);
  const refresh = useRefreshTeam();
  const deliver = useInvitationDelivery({ onClose, onLink });
  const [editing, setEditing] = useState<Access["directories"][number]>();
  const { id, email, role } = person;
  const source: Question<"staff.replace">["source"] =
    "name" in person ? { kind: "member", id, email, role: role.id } : { kind: "invitation", id };
  const known = (role: string | null) => roles.roles.some((one) => one.id === role);
  const form = useForm<{ email: string; role: string | null; access: Access; confirmed: boolean }>({
    saved: { email, role: role.id, access, confirmed: false },
    required: ["email", "role"],
    check: ({ confirmed, role }) => ({
      confirmed: confirmed ? undefined : text.verify,
      role: known(role) ? undefined : assignments.chooseRole,
    }),
    save: async ({ email, role, access: { assignments, revision } }) => {
      try {
        const link = await api.call("staff.replace", {
          source,
          email,
          role: role ?? "",
          revision,
          assignments,
        });
        await deliver(email, link);
      } catch (error) {
        if (!(error instanceof StaffRefusal)) throw error;
        if (error.fields.includes("email")) return { mistakes: { email: error.message } };
        if (!["condition", "not_found"].includes(error.code)) throw error;
        await refresh();
        onClose();
        toast.error(`${error.message} ${text.stale}`);
      }
      return undefined;
    },
  });
  const next = form.values.access;
  if (editing)
    return (
      <AssignmentsPanel
        member={{ id, name: "name" in person ? person.name : form.values.email }}
        directory={editing}
        access={next}
        roles={roles}
        onChoose={(chosen) => {
          form.change("access", chosen);
          setEditing(undefined);
        }}
        onClose={() => setEditing(undefined)}
      />
    );

  const summary = (review: Access, directory: string) => {
    const names = review.assignments
      .filter((one) => one.directory === directory)
      .map(({ target, role }) =>
        assignments.withRole(
          target === null
            ? assignments.all(nameOf(directory))
            : titleIn(review.titles, directory, target) === undefined
              ? text.unavailable(target)
              : titleOf(review.titles, directory, target),
          known(role) ? roleName(role) : text.unavailable(role),
        ),
      );
    return names.length ? assignments.names(names) : assignments.none;
  };
  const directories = [
    ...new Set([
      ...access.directories.map((one) => one.directory),
      ...access.assignments.map((one) => one.directory),
    ]),
  ];
  const lost = next.assignments.some(
    ({ directory, target, role }) =>
      !access.directories.some((one) => one.directory === directory) ||
      !known(role) ||
      (target !== null && titleIn(next.titles, directory, target) === undefined),
  );
  const remove = (directory: string) =>
    form.change("access", {
      ...next,
      assignments: next.assignments.filter((one) => one.directory !== directory),
    });
  return (
    <FormDialog
      isOpen
      isWide
      isBeside
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      form={form}
      title={"name" in person ? text.title(person.name) : text.reissue}
      submit={lost ? undefined : source.kind === "member" ? text.submit : text.send}
      needsPerson={{
        kind: "send",
        consequence: source.kind === "member" ? text.revoked : text.rotated,
      }}
    >
      <GroupField label={source.kind === "member" ? text.current : text.previous}>
        <p className="wrap-anywhere">{email}</p>
        <p className="wrap-anywhere">
          {assignments.siteRole}: {role.label}
        </p>
        {directories.map((directory) => (
          <p className="wrap-anywhere" key={directory}>
            {nameOf(directory)}: {summary(access, directory)}
          </p>
        ))}
      </GroupField>
      <GroupField label={text.next}>
        <TextField
          label={team.theirEmail}
          type="email"
          {...form.field("email")}
          onChange={(value) => {
            form.change("email", value);
            form.change("confirmed", false);
          }}
        />
        <SelectField
          label={assignments.siteRole}
          choices={roles.roles.map((one) => ({ value: one.id, label: one.label }))}
          {...form.field("role")}
        />
        {form.values.role === ownerRole && <Notice tone="waiting">{powers}</Notice>}
        {directories.map((directory) => {
          const live = access.directories.find((one) => one.directory === directory);
          const title = assignments.in(nameOf(directory));
          return (
            <div className="grid gap-1" key={directory}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="wrap-anywhere">{title}</h3>
                {live ? (
                  <Button
                    label={assignments.change}
                    about={title}
                    onAction={() => setEditing(live)}
                  />
                ) : (
                  next.assignments.some((one) => one.directory === directory) && (
                    <Button
                      label={text.remove(nameOf(directory))}
                      onAction={() => remove(directory)}
                    />
                  )
                )}
              </div>
              <p className="wrap-anywhere">{summary(next, directory)}</p>
            </div>
          );
        })}
        {lost && <Notice tone="bad">{text.lost}</Notice>}
      </GroupField>
      <p>{text.fresh}</p>
      <CheckField label={text.identity} {...form.field("confirmed")} />
    </FormDialog>
  );
}
