import { StaffRefusal } from "@repo/staff-client";
import {
  Button,
  FormDialog,
  GroupField,
  Notice,
  PickField,
  RadioField,
  SelectField,
  useForm,
  type SearchFound,
} from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { api, type Question } from "../../../api.ts";
import { titleIn, useTitleOf } from "../../../fields/describe.ts";
import { useWords } from "../../../i18n/words.ts";
import { searchEntries } from "../../../lists/filters.ts";
import { useMe } from "../../../shell/me.ts";
import {
  accessQuery,
  useRefreshAccess,
  useRefreshTeam,
  type Access,
  type Roles,
  type Team,
} from "../data.ts";
import { Rights, roleNameIn, useCollectionName } from "./rights.tsx";
import { words } from "./words.ts";

type Assignments = Question<"staff.save_assignments">["assignments"];

interface Chosen {
  readonly target: string;
  readonly role: string | null;
}

/** Nothing and everything are both a choice, so neither is only a list that happens to be empty. */
interface Draft {
  readonly reach: "nothing" | "some" | "everything";
  readonly some: readonly Chosen[];
  readonly roleForAll: string | null;
}

function draftOf({ assignments }: Access, directory: string): Draft {
  const mine = assignments.filter((one) => one.directory === directory);
  const some = mine.flatMap(({ target, role }) => (target === null ? [] : [{ target, role }]));
  const roleForAll = mine.find(({ target }) => target === null)?.role ?? null;
  return {
    reach: roleForAll !== null ? "everything" : some.length ? "some" : "nothing",
    some,
    roleForAll,
  };
}

function assignmentsOf({ reach, some, roleForAll }: Draft): Assignments {
  if (reach === "nothing") return [];
  const chosen = reach === "some" ? some : [{ target: null, role: roleForAll }];
  return chosen.flatMap(({ target, role }) => (role === null ? [] : [{ target, role }]));
}

const isSame = (one: Assignments, other: Assignments) =>
  one.length === other.length &&
  one.every(({ target, role }) =>
    other.some((theirs) => theirs.target === target && theirs.role === role),
  );

interface AssignmentsPanelProps {
  member: Pick<Team["members"][number], "id" | "name">;
  /** Stages choices on an invitation without changing live access. */
  onChoose?: (access: Access) => void;
  directory: Access["directories"][number];
  access: Access;
  roles: Roles;
  onClose: () => void;
}

/** Changes what somebody works with in one directory. It saves against the access that it shows. */
export function AssignmentsPanel({
  member: { id, name },
  onChoose,
  directory: { directory, collections: known },
  access,
  roles,
  onClose,
}: AssignmentsPanelProps) {
  const text = useWords(words);
  const nameOf = useCollectionName();
  const titleOf = useTitleOf();
  const roleName = roleNameIn(roles);
  const client = useQueryClient();
  const refreshTeam = useRefreshTeam();
  const refreshAccess = useRefreshAccess(id);
  const isOwn = useMe().id === id;
  // The page can refresh behind the panel. What the owner reads here only changes when it says so.
  const [seen, setSeen] = useState(access);
  const [titles, setTitles] = useState(access.titles);
  const [stale, setStale] = useState<string>();

  const place = nameOf(directory);
  const collections =
    seen.directories.find((one) => one.directory === directory)?.collections ?? known;
  const opened = text.names(collections.map(nameOf));
  const isRole = (role: string | null) => roles.roles.some((one) => one.id === role);
  const saved = draftOf(seen, directory);

  const form = useForm<{ access: Draft }>({
    saved: { access: saved },
    check: ({ access: { reach, some, roleForAll } }) => {
      if (reach === "nothing") return {};
      if (reach === "everything")
        return { "access.all": isRole(roleForAll) ? undefined : text.chooseRole };
      return {
        "access.some": some.length ? undefined : text.chooseOne,
        ...Object.fromEntries(
          some.flatMap(({ target, role }) => {
            if (titleIn(titles, directory, target) === undefined)
              return [[`access.${target}`, titleOf(titles, directory, target)]];
            return isRole(role) ? [] : [[`access.${target}`, text.chooseRole]];
          }),
        ),
      };
    },
    save: async (values) => {
      setStale(undefined);
      const assignments = assignmentsOf(values.access);
      if (onChoose) {
        onChoose({
          ...seen,
          titles,
          assignments: [
            ...seen.assignments.filter((one) => one.directory !== directory),
            ...assignments.map((one) => ({ directory, ...one })),
          ],
        });
        return undefined;
      }
      try {
        const { revision } = seen;
        await api.call("staff.save_assignments", { id, directory, revision, assignments });
      } catch (refused) {
        const isStale =
          refused instanceof StaffRefusal && ["condition", "not_found"].includes(refused.code);
        if (!isStale) throw refused;
        await refreshTeam();
        const now = await client.query(accessQuery(id));
        // The answer to an earlier try can get lost after it was saved.
        if (!isSame(assignmentsOf(draftOf(now, directory)), assignments)) {
          const entries = values.access.some.map(({ target }) => ({
            collection: directory,
            id: target,
          }));
          const chosen = entries.length ? await api.call("entries.titles", { entries }) : [];
          setTitles([...now.titles, ...chosen]);
          setSeen(now);
          setStale(refused.message);
          return {};
        }
      }
      await refreshAccess();
      return undefined;
    },
  });

  const field = form.field("access");
  const draft = field.value;
  const change = (next: Partial<Draft>) => form.change("access", { ...draft, ...next });
  const chosen = assignmentsOf(draft);
  const named = assignmentsOf(saved).map(({ target, role }) =>
    text.withRole(
      target === null ? text.everything(place) : titleOf(titles, directory, target),
      roleName(role),
    ),
  );

  return (
    <FormDialog
      isOpen
      isBeside
      isWide
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.title(name, place)}
      description={text.decide(opened)}
      submit={onChoose ? text.choose : text.save}
      {...(!onChoose && {
        done: text.saved(name),
        needsPerson: {
          kind: "allow",
          consequence:
            draft.reach === "nothing" ? text.takesAway(name, opened) : text.covers(opened),
        },
      })}
    >
      {onChoose && <Notice>{text.onInvitation}</Notice>}
      {isOwn && <Notice>{text.own}</Notice>}
      <RadioField
        label={text.worksWith(name)}
        choices={[
          { value: "nothing", label: text.nothing(place) },
          { value: "some", label: text.some, hint: text.someHint },
          { value: "everything", label: text.everything(place), hint: text.everythingHint },
        ]}
        value={draft.reach}
        onChange={(reach) => reach && change({ reach })}
        onTakeTheirs={field.onTakeTheirs}
      />
      {draft.reach === "some" && (
        <Some
          label={text.chosen(place)}
          error={form.mistakeAt("access.some")}
          mistakeOf={(target) => form.mistakeAt(`access.${target}`)}
          titleOf={(target) => titleOf(titles, directory, target)}
          search={searchEntries(directory)}
          roles={roles}
          value={draft.some}
          onChange={(some) => change({ some })}
          onAdd={(target, title) => {
            setTitles((now) => [...now, { collection: directory, id: target, title }]);
            change({ some: [...draft.some, { target, role: null }] });
          }}
        />
      )}
      {draft.reach === "everything" && (
        <>
          <Notice tone="waiting" title={text.allTitle(place)}>
            {text.allWhy(name)}
          </Notice>
          <SelectField
            label={text.roleForAll}
            choices={roles.roles.map((role) => ({ value: role.id, label: role.label }))}
            value={draft.roleForAll}
            onChange={(roleForAll) => change({ roleForAll })}
            error={form.mistakeAt("access.all")}
            isRequired
          />
        </>
      )}
      <Rights all={roles} roles={chosen.map(({ role }) => role)} collections={collections} />
      {stale !== undefined && (
        <Notice tone="bad" title={text.stale}>
          {stale} {named.length ? text.nowHas(name, text.names(named)) : text.nowNone(name)}
        </Notice>
      )}
    </FormDialog>
  );
}

interface SomeProps {
  label: string;
  error: string | undefined;
  mistakeOf: (target: string) => string | undefined;
  titleOf: (target: string) => string;
  search: SearchFound;
  roles: Roles;
  value: readonly Chosen[];
  onChange: (value: readonly Chosen[]) => void;
  onAdd: (target: string, title: string) => void;
}

/** Some records of the directory, each with a role of its own. */
function Some({
  label,
  error,
  mistakeOf,
  titleOf,
  search,
  roles,
  value,
  onChange,
  onAdd,
}: SomeProps) {
  const text = useWords(words);
  const group = useRef<HTMLDivElement>(null);
  // What somebody pressed goes away with its row, or with the search that starts over.
  const [lands, setLands] = useState<{ readonly on: string }>();
  useEffect(() => {
    if (lands) group.current?.querySelector<HTMLElement>(lands.on)?.focus();
  }, [lands]);
  return (
    <GroupField label={label} error={error}>
      <div ref={group} className="grid gap-1.5">
        {value.length > 0 && (
          <ul
            tabIndex={-1}
            aria-label={label}
            className="border-border divide-border divide-y border-y outline-none"
          >
            {value.map(({ target, role }) => {
              const title = titleOf(target);
              return (
                <li
                  key={target}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)_auto]"
                >
                  <span className="font-semibold wrap-anywhere">{title}</span>
                  <div className="max-sm:col-span-2 max-sm:row-start-2">
                    <SelectField
                      label={text.roleFor(title)}
                      isLabelHidden
                      choices={roles.roles.map((one) => ({ value: one.id, label: one.label }))}
                      value={role}
                      onChange={(next) =>
                        onChange(
                          value.map((one) =>
                            one.target === target ? { target, role: next } : one,
                          ),
                        )
                      }
                      error={mistakeOf(target)}
                      isRequired
                    />
                  </div>
                  <Button
                    variant="quiet"
                    isIconOnly
                    label={text.remove(title)}
                    icon={<X aria-hidden />}
                    onAction={() => {
                      setLands({ on: value.length > 1 ? "ul" : "input" });
                      onChange(value.filter((one) => one.target !== target));
                    }}
                  />
                </li>
              );
            })}
          </ul>
        )}
        <PickField
          // Starts over for the next one.
          key={value.length}
          label={`${label}: ${text.add}`}
          isLabelHidden
          placeholder={text.add}
          search={async (typed, options) => {
            const { items, hasMore } = await search(typed, options);
            const isNew = (id: string) => !value.some(({ target }) => target === id);
            return { items: items.filter((one) => isNew(one.value)), hasMore };
          }}
          value={null}
          onChange={(found) => {
            if (!found) return;
            // It still needs its role.
            setLands({ on: "li:last-child [role=combobox]" });
            onAdd(found.value, found.label);
          }}
        />
      </div>
    </GroupField>
  );
}
