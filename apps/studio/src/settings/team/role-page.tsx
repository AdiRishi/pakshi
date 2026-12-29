import type { Permission } from "@repo/definition";
import {
  Button,
  CheckField,
  Disclosure,
  Fields,
  Form,
  Loaded,
  Notice,
  Section,
  TextField,
  toast,
  useForm,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Eye } from "lucide-react";
import { useState, type ReactNode } from "react";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { lookAsRole } from "../../shell/looked-at.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { Page } from "../../shell/page.tsx";
import { useSite } from "../../shell/site.ts";
import { words as settingsWords } from "../words.ts";
import { groupsOf, tick, type GroupName } from "./boxes.ts";
import {
  ownerRole,
  peopleWith,
  rolesQuery,
  teamQuery,
  useRefreshTeam,
  type Choice,
  type Role,
  type Roles,
} from "./data.ts";
import { RolePreview } from "./role-preview.tsx";
import { words } from "./words.ts";

export function RolePage() {
  const { id } = getRouteApi("/studio/settings/roles/$id").useParams();
  const query = useQuery(rolesQuery);
  return (
    <Loaded from={query}>
      {(all) => {
        const role = all.roles.find((one) => one.id === id);
        return role ? <RoleForm key={id} all={all} role={role} /> : <NotFound />;
      }}
    </Loaded>
  );
}

export function NewRole() {
  const { from } = getRouteApi("/studio/settings/roles/new").useSearch();
  const query = useQuery(rolesQuery);
  return (
    <Loaded from={query}>
      {(all) => (
        <RoleForm key={from} all={all} from={all.roles.find(({ id }) => id === from)?.can ?? []} />
      )}
    </Loaded>
  );
}

interface RoleFormProps {
  all: Roles;
  /** A new one if it is left out. */
  role?: Role;
  /** What a new one starts with. */
  from?: readonly Permission[];
}

/** One role: its name, and as sentences what its people can do. */
function RoleForm({ all: { roles, permissions, studio }, role, from = [] }: RoleFormProps) {
  const text = useWords(words);
  const navigate = useNavigate();
  const refresh = useRefreshTeam();
  const { howMany } = useWords(settingsWords);
  const count = role?.people ?? 0;
  const team = useQuery({ ...teamQuery, enabled: count > 0 });
  const [id] = useState(() => role?.id ?? crypto.randomUUID());
  const isOwner = role?.id === ownerRole;
  const names = role && peopleWith(team.data, role);
  const who = names ? text.names(names) : howMany(count, 0);
  // What the site has no more can't be saved, and it is in `lost`.
  const theirs = (can: readonly Permission[]) =>
    permissions.flatMap(({ name }) => (can.includes(name) ? [name] : []));

  const form = useForm<{ label: string; can: readonly Permission[] }>({
    saved: { label: role?.label ?? "", can: role ? theirs(role.can) : [] },
    required: ["label"],
    check: ({ can }) => ({ can: can.length ? undefined : text.needsOne }),
    save: async ({ label, can }) => {
      await api.call("staff.save_role", { id, label, can });
      await refresh();
    },
  });
  const [isFilled, setIsFilled] = useState(false);
  if (from.length && !isFilled) {
    setIsFilled(true);
    form.change("can", theirs(from));
  }
  const { label, can } = form.values;
  const goBack = () => navigate({ to: "/settings/roles", ignoreBlocker: true });

  return (
    <Page
      title={role?.label ?? text.newRole}
      back={{ label: text.roles, link: <Link to="/settings/roles" /> }}
      facts={
        role &&
        (count ? (
          <>
            {text.haveIt(who, count)} {!names && !team.isPending && text.namesUnavailable}
          </>
        ) : (
          text.nobodyHasIt
        ))
      }
      {...(role &&
        !isOwner && {
          actions: [
            {
              label: form.hasChanges ? text.saveToLook : text.look,
              icon: <Eye aria-hidden />,
              isDisabled: form.hasChanges,
              onAction: () => lookAsRole(id),
            },
          ],
          more: [
            [
              {
                label: text.duplicate,
                link: <Link to="/settings/roles/new" search={{ from: id }} />,
              },
            ],
            [
              {
                label: text.delete,
                isDisabled: role.people > 0,
                onAction: async () => {
                  await api.call("staff.delete_role", { id });
                  toast.success(text.deleted(role.label));
                  await goBack();
                  await refresh();
                },
                asks: {
                  kind: "delete",
                  question: text.deleteTitle(role.label),
                  consequence: text.deleteWhy,
                  confirm: text.deleteConfirm,
                },
              },
            ],
          ],
        })}
      saving={{
        isNew: !role || role.lost.length > 0,
        done: text.saved,
        needsPerson: {
          kind: "allow",
          consequence: count ? text.countsFor(who) : text.countsForNobody,
        },
        onSaved: () => {
          if (!role) goBack().catch(reportError);
        },
      }}
      aside={
        <RolePreview
          id={id}
          studio={studio}
          name={label || text.thisRole}
          can={isOwner ? permissions.map(({ name }) => name) : can}
          isOwner={isOwner}
        />
      }
    >
      {isOwner ? (
        <p className="max-w-prose">{text.ownerWhy}</p>
      ) : (
        <Form form={form}>
          {role && role.lost.length > 0 && (
            <Notice tone="waiting" title={text.lost}>
              <ul className="list-disc ps-5">
                {role.lost.map((sentence) => (
                  <li key={sentence}>{sentence}</li>
                ))}
              </ul>
              <p>{text.lostWhy}</p>
            </Notice>
          )}
          <div className="max-w-sm">
            <TextField label={text.name} hint={text.jobHint} {...form.field("label")} />
          </div>
          {!role && can.length === 0 && (
            <Section title={text.startFrom}>
              <div className="flex flex-wrap gap-2">
                {roles
                  .filter((one) => one.id !== ownerRole)
                  .map((one) => (
                    <Button
                      key={one.id}
                      label={one.label}
                      onAction={() => form.change("can", theirs(one.can))}
                    />
                  ))}
              </div>
            </Section>
          )}
          {form.field("can").error !== undefined && (
            <p role="alert" className="text-destructive">
              {form.field("can").error}
            </p>
          )}
          <Boxes choices={permissions} can={can} onChange={(next) => form.change("can", next)} />
        </Form>
      )}
    </Page>
  );
}

interface BoxesProps {
  choices: readonly Choice[];
  can: readonly Permission[];
  onChange: (can: readonly Permission[]) => void;
}

function Boxes({ choices, can, onChange }: BoxesProps) {
  const text = useWords(words);
  const { collections, names } = useSite();
  const lists = new Set(
    collections.flatMap(({ name, made }) => (made === "records" || made === "form" ? [name] : [])),
  );
  const why: Partial<Record<GroupName, string>> = {
    payments: text.moneyWhy,
    settings: text.settingsWhy,
  };
  const box = ({ name, label }: Choice) => (
    <CheckField
      key={name}
      label={label}
      value={can.includes(name)}
      onChange={(isOn) => onChange(tick(choices, can, { name, isOn }))}
    />
  );
  return (
    <div className="gap-x-10 *:mb-8 *:break-inside-avoid md:columns-2">
      {groupsOf(choices, lists).map((group) => (
        <Fields
          key={group.name}
          title={names[group.name] ?? text.groups[group.name]}
          description={why[group.name]}
        >
          {group.choices.map(box)}
          {group.parts.length > 0 && <Parts>{group.parts.map(box)}</Parts>}
        </Fields>
      ))}
    </div>
  );
}

/** Few owners need these, and a site can have many. */
function Parts({ children }: { children: ReactNode }) {
  const { differentParts } = useWords(words);
  const [isOpen, setIsOpen] = useState(false);
  return (
    <Disclosure title={differentParts} isOpen={isOpen} onOpenChange={setIsOpen}>
      <div className="grid gap-3 ps-6 pt-2">{children}</div>
    </Disclosure>
  );
}
