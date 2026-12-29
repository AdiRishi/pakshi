import { labelOf } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";
import {
  Facts,
  Form,
  Loaded,
  Notice,
  PickField,
  Section,
  TextLink,
  useFormat,
  type Found,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { CalendarSync } from "lucide-react";
import { useState } from "react";

import { useHistoryOf } from "../activity/use-history.tsx";
import { api, type Answer } from "../api.ts";
import { Show } from "../fields/show.tsx";
import { isBlank, readText } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { searchPeople } from "../lists/filters.ts";
import { backToList, wayOf } from "../lists/way.ts";
import { MoneyAbout } from "../money/about.tsx";
import { Notes } from "../notes/notes.tsx";
import { nameOfPerson } from "../people/data.ts";
import { useCan } from "../shell/me.ts";
import { NotFound } from "../shell/not-found.tsx";
import { Page } from "../shell/page.tsx";
import { useCollection, type Collection } from "../shell/site.ts";
import { recordQuery, refreshRecords } from "./data.ts";
import { useDeleting } from "./delete.ts";
import { Compared, RecordMark, useModerating } from "./moderation.tsx";
import { RecordFields } from "./record-fields.tsx";
import { Related } from "./related.tsx";
import { RepeatRecord } from "./repeat-record.tsx";
import { datesIn } from "./repeat.ts";
import { useSiteActions } from "./site-actions.tsx";
import { editable, isSetBySite, startsOf, useRecordForm } from "./use-record-form.ts";
import { useSavedRecord } from "./use-saved-record.ts";
import { words } from "./words.ts";

/** Leads back to the list as somebody left it. */
function backTo({ name, label }: Collection) {
  const { search, state } = backToList(name);
  return {
    label,
    link: (
      <Link
        to="/records/$collection"
        params={{ collection: name }}
        search={search}
        state={(from) => ({ listKey: from.listKey ?? state.listKey })}
      />
    ),
  };
}

export function RecordPage() {
  const { collection: name, id } = getRouteApi("/studio/records/$collection/$id").useParams();
  const collection = useCollection(name);
  const query = useQuery({ ...recordQuery(name, id), enabled: collection?.made === "records" });
  if (collection?.made !== "records") return <NotFound />;
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") return <NotFound />;
  if (query.data)
    return <Record key={`${name} ${id}`} collection={collection} opened={query.data} />;
  return (
    <Page title={collection.label} back={backTo(collection)}>
      <Loaded from={query}>{() => null}</Loaded>
    </Page>
  );
}

interface RecordProps {
  collection: Collection;
  opened: Answer<"records.open">;
}

function Record({ collection, opened }: RecordProps) {
  const { record, titles } = opened;
  const { name, fields, can } = collection;
  const text = useWords(words);
  const { momentInside } = useFormat();
  const navigate = useNavigate();
  const [isRepeating, setIsRepeating] = useState(false);
  const isDeleted = record.deletedAt !== null;
  const isOpen = can.change && !isDeleted;
  const title = record.title || text.untitled;

  const form = useSavedRecord({ collection, record });
  const site = useSiteActions({ collection, record, titles }, form.hasChanges || form.isSaving);
  const moderating = useModerating(collection, record, { title, isEdited: form.hasChanges });
  const [first, second, ...others] = [...moderating.actions, ...site.actions];
  const deleting = useDeleting(collection, record, () =>
    navigate({
      to: "/records/$collection",
      params: { collection: name },
      search: wayOf(name)?.address ?? {},
      ignoreBlocker: true,
    }),
  );
  const history = useHistoryOf({ kind: "entry", collection: name, id: record.id, name: title });
  const seesPeople = useCan()("people.read");
  const canRepeat = can.create && !isDeleted && datesIn(fields, record.values).length > 0;

  const ids = wayOf(name)?.ids ?? [];
  const at = ids.indexOf(record.id);
  const beside = (label: string, id: string | undefined) =>
    at < 0 || id === undefined
      ? undefined
      : { label, link: <Link to="/records/$collection/$id" params={{ collection: name, id }} /> };

  const read = Object.entries(fields).filter(
    ([field, one]) => (isOpen ? isSetBySite(one) : true) && !isBlank(record.values[field]),
  );
  return (
    <Page
      title={title}
      back={backTo(collection)}
      facts={
        <span className="flex flex-wrap gap-x-4">
          <RecordMark moderation={record.moderation} />
          <span>{text.addedOn(momentInside(record.createdAt))}</span>
          {record.account && (
            <span>
              {`${text.belongsTo}: `}
              {seesPeople ? (
                <TextLink link={<Link to="/people/$id" params={{ id: record.account.id }} />}>
                  {nameOfPerson(record.account)}
                </TextLink>
              ) : (
                nameOfPerson(record.account) || text.ownerUnnamed
              )}
            </span>
          )}
        </span>
      }
      saving={{ note: site.actions.length ? text.saveBeforeAction : undefined }}
      mainAction={first}
      actions={second ? [second] : []}
      more={[
        others,
        canRepeat
          ? [
              {
                label: text.repeat,
                icon: <CalendarSync aria-hidden />,
                onAction: () => setIsRepeating(true),
              },
            ]
          : [],
        history,
        isDeleted ? [] : deleting,
      ]}
      beside={{
        previous: beside(text.previous, ids[at - 1]),
        next: beside(text.next, ids[at + 1]),
      }}
    >
      <div className="grid max-w-2xl gap-4">
        {isDeleted && (
          <Notice title={text.wasDeleted(momentInside(record.deletedAt ?? 0))} actions={deleting}>
            {text.wasDeletedWhy}
          </Notice>
        )}
        {!isDeleted && <Compared collection={collection} opened={opened} />}
        {isOpen && (
          <Form form={form}>
            <RecordFields collection={name} fields={editable(fields)} form={form} titles={titles} />
          </Form>
        )}
        {read.length > 0 && (
          <Section title={isOpen ? text.bySite : text.details}>
            <Facts
              items={read.map(([field, one]) => [
                labelOf(field, one),
                <Show key={field} field={one} value={record.values[field]} titles={titles} />,
              ])}
            />
          </Section>
        )}
        <div className="empty:hidden">
          <MoneyAbout about={{ record: { collection: name, id: record.id } }} />
        </div>
        <Related collection={name} id={record.id} title={title} />
        <Notes about={{ kind: "entry", collection: name, id: record.id }} />
      </div>
      {site.dialog}
      {moderating.dialog}
      {isRepeating && (
        <RepeatRecord
          collection={collection}
          record={record}
          onClose={() => setIsRepeating(false)}
        />
      )}
    </Page>
  );
}

const owner = "accountId";

export function NewRecordPage() {
  const { collection: name } = getRouteApi("/studio/records/$collection/new").useParams();
  const collection = useCollection(name);
  if (!collection?.can.create || collection.made !== "records") return <NotFound />;
  return <NewRecord key={name} collection={collection} />;
}

function NewRecord({ collection }: { collection: Collection }) {
  const { name, label, owned } = collection;
  const text = useWords(words);
  const client = useQueryClient();
  const navigate = useNavigate();
  const fields = editable(collection.fields);
  // The ID stays the same when somebody presses twice, so that nothing is saved twice.
  const [id] = useState(() => crypto.randomUUID());
  const [person, setPerson] = useState<Found | null>(null);
  const { values: given = {} } = getRouteApi("/studio/records/$collection/new").useSearch();
  const form = useRecordForm({
    fields,
    saved: {
      ...startsOf(fields),
      ...Object.fromEntries(Object.entries(given).filter(([field]) => field in fields)),
    },
    required: owned ? [owner] : [],
    send: async (values) => {
      await api.call("records.create", { collection: name, id, values });
      await refreshRecords(client);
    },
  });
  return (
    <Page
      title={text.newIn(label)}
      back={backTo(collection)}
      saving={{
        isNew: true,
        onSaved: () => {
          navigate({
            to: "/records/$collection/$id",
            params: { collection: name, id },
            replace: true,
            ignoreBlocker: true,
          }).catch(reportError);
        },
      }}
    >
      <div className="max-w-2xl">
        <Form form={form}>
          {owned && (
            <PickField
              {...form.field(owner)}
              label={text.belongsTo}
              search={searchPeople}
              value={person?.value === readText(form.values[owner]) ? person : null}
              onChange={(next) => {
                setPerson(next);
                form.change(owner, next?.value ?? null);
              }}
            />
          )}
          <RecordFields collection={name} fields={fields} form={form} titles={[]} />
        </Form>
      </div>
    </Page>
  );
}
