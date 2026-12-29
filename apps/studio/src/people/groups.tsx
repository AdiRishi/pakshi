import { StaffRefusal } from "@repo/staff-client";
import {
  ChecksField,
  FormDialog,
  Section,
  SelectField,
  TextField,
  TextLink,
  useForm,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { api, ask, type Answer, type Question } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useCan } from "../shell/me.ts";
import { nameOfPerson, refreshPeople, type Person } from "./data.ts";
import { words } from "./group-words.ts";

export type Group = Answer<"groups.list">[number];

export const useGroups = () => useQuery(ask("groups.list", {})).data ?? [];

/** What the list of people calls the filter for a group. */
export const inGroup = "in.group";
/** The list with only the people of one group. */
export const linkToGroup = (id: string) => (
  <Link to="/people" search={{ filters: { [inGroup]: { choices: [id] } } }} />
);

/** Asks for the name of a new group, or for another name of one. */
export function GroupDialog({ group, onClose }: { group?: Group; onClose: () => void }) {
  const text = useWords(words);
  const client = useQueryClient();
  const form = useForm({
    saved: { name: group?.name ?? "" },
    required: ["name"],
    save: async ({ name }) => {
      await (group
        ? api.call("groups.rename", { id: group.id, name })
        : api.call("groups.create", { name }));
      await refreshPeople(client);
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={group ? text.renameTitle(group.name) : text.add}
      submit={group ? text.save : text.add}
      done={group ? text.renamed : text.added(form.values.name.trim())}
    >
      <TextField label={text.name} hint={text.nameHint} {...form.field("name")} />
    </FormDialog>
  );
}

/** The groups of one person, on their page. */
export function GroupsOf({ person }: { person: Person }) {
  const text = useWords(words);
  const canEdit = useCan()("people.edit");
  const [isChanging, setIsChanging] = useState(false);
  const { groups } = person;
  if (!canEdit && !groups.length) return null;
  return (
    <Section
      title={text.groups}
      action={canEdit ? { label: text.change, onAction: () => setIsChanging(true) } : undefined}
    >
      {groups.length > 0 ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
          {groups.map(({ id, name }) => (
            <li key={id}>
              <TextLink link={linkToGroup(id)}>{name}</TextLink>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">{text.inNone}</p>
      )}
      {isChanging && <ChangeGroups person={person} onClose={() => setIsChanging(false)} />}
    </Section>
  );
}

function ChangeGroups({ person, onClose }: { person: Person; onClose: () => void }) {
  const { id } = person;
  const text = useWords(words);
  const client = useQueryClient();
  const available = useGroups();
  const [reviewed, setReviewed] = useState<readonly Group[]>();
  const all = reviewed ?? available;
  const [before] = useState(() => person.groups.map((group) => group.id));
  const [retry, setRetry] = useState<Question<"groups.change">>();
  const form = useForm<{ chosen: readonly string[]; added: string }>({
    saved: { chosen: before, added: "" },
    save: async ({ chosen, added }) => {
      const name = added.trim();
      const change = retry ?? {
        id,
        join: chosen.filter((group) => !before.includes(group)),
        leave: before.filter((group) => !chosen.includes(group)),
        ...(name && { create: { once: crypto.randomUUID(), name } }),
      };
      if (!change.join.length && !change.leave.length && !change.create) return;
      setReviewed(all);
      try {
        await api.call("groups.change", change);
      } catch (error) {
        if (!(error instanceof StaffRefusal)) setRetry(change);
        throw error;
      } finally {
        await refreshPeople(client);
      }
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.changeTitle(nameOfPerson(person))}
      submit={text.save}
      done={text.changed}
    >
      {all.length > 0 && (
        <ChecksField
          label={text.groups}
          isDisabled={!!retry}
          choices={all.map(({ id: value, name: label }) => ({ value, label }))}
          {...form.field("chosen")}
        />
      )}
      <TextField
        label={all.length > 0 ? text.alsoNew : text.add}
        isDisabled={!!retry}
        hint={retry ? text.retryHint : text.nameHint}
        {...form.field("added")}
      />
    </FormDialog>
  );
}

const newGroup = "new";

interface ChooseGroupProps {
  does: "join" | "leave";
  /** How many people somebody has chosen. */
  count: string;
  send: (group: string) => Promise<void>;
  onClose: () => void;
}

/** Asks into which group many people go, or out of which one. */
export function ChooseGroup({ does, count, send, onClose }: ChooseGroupProps) {
  const text = useWords(words);
  const client = useQueryClient();
  const all = useGroups();
  const joins = does === "join";
  const form = useForm<{ group: string | null; name: string }>({
    saved: { group: all[0]?.id ?? (joins ? newGroup : null), name: "" },
    required: ["group"],
    check: ({ group, name }) => ({
      name: group === newGroup && !name.trim() ? text.name : undefined,
    }),
    save: async ({ group, name }) => {
      if (group === null) return;
      if (group === newGroup) {
        const { id } = await api.call("groups.create", { name });
        form.change("group", id);
        await refreshPeople(client);
        await send(id);
      } else await send(group);
      onClose();
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={joins ? text.joinTitle(count) : text.leaveTitle(count)}
      submit={joins ? text.joinDone : text.leaveDone}
    >
      {all.length > 0 && (
        <SelectField
          label={text.group}
          choices={[
            ...all.map(({ id: value, name: label }) => ({ value, label })),
            ...(joins ? [{ value: newGroup, label: text.makeNew }] : []),
          ]}
          {...form.field("group")}
        />
      )}
      {form.values.group === newGroup && (
        <TextField label={text.name} hint={text.nameHint} {...form.field("name")} isRequired />
      )}
    </FormDialog>
  );
}
