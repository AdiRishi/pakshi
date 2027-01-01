import { isSetBySite, labelOf, type FieldDefinition } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";
import {
  Facts,
  Form,
  Loaded,
  Notice,
  PickField,
  Section,
  TextLink,
  toast,
  useFormat,
  type Found,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { CalendarSync } from "lucide-react";
import { useState } from "react";

import { useHistoryOf } from "../activity/use-history.tsx";
import { api, type Answer } from "../api.ts";
import { useDescribe } from "../fields/describe.ts";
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
import { siteQuery, useCollection, useSite, type Collection } from "../shell/site.ts";
import {
  canWith,
  destinationsQuery,
  recordQuery,
  refreshAccess,
  refreshRecords,
  searchDestinations,
  type Destinations,
} from "./data.ts";
import { useDeleting } from "./delete.ts";
import { Compared, RecordMark, useModerating } from "./moderation.tsx";
import { RecordFields } from "./record-fields.tsx";
import { Related } from "./related.tsx";
import { RepeatRecord } from "./repeat-record.tsx";
import { datesIn } from "./repeat.ts";
import { useSiteActions } from "./site-actions.tsx";
import { isLost } from "./use-attempt.ts";
import { changeable, editable, startsOf, useRecordForm } from "./use-record-form.ts";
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
  if (query.error instanceof StaffRefusal && query.error.code === "not_found")
    // Somebody who has this record open hears that it's gone, and not only that nothing is here.
    return collection.staffScope !== undefined && query.data ? (
      <Unavailable collection={collection} />
    ) : (
      <NotFound />
    );
  if (query.data)
    return <Record key={`${name} ${id}`} collection={collection} opened={query.data} />;
  return (
    <Page title={collection.label} back={backTo(collection)}>
      <Loaded from={query}>{() => null}</Loaded>
    </Page>
  );
}

function Unavailable({ collection }: { collection: Collection }) {
  const text = useWords(words);
  return (
    <Page title={collection.label} back={backTo(collection)}>
      <div className="max-w-2xl">
        <Notice tone="waiting" title={text.unavailable}>
          {text.unavailableWhy}
        </Notice>
      </div>
    </Page>
  );
}

interface RecordProps {
  collection: Collection;
  opened: Answer<"records.open">;
}

function Record({ collection, opened }: RecordProps) {
  const { record, titles } = opened;
  const { name, fields, staffScope } = collection;
  const can = canWith(collection, record);
  const text = useWords(words);
  const describe = useDescribe();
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
  // A copy stays where the record is, so it takes the same right as changing this one.
  const canRepeat =
    collection.can.create &&
    (staffScope === undefined || can.change) &&
    !isDeleted &&
    datesIn(fields, record.values).length > 0;

  const ids = wayOf(name)?.ids ?? [];
  const at = ids.indexOf(record.id);
  const beside = (label: string, id: string | undefined) =>
    at < 0 || id === undefined
      ? undefined
      : { label, link: <Link to="/records/$collection/$id" params={{ collection: name, id }} /> };

  const read = Object.entries(fields).filter(
    ([field, one]) =>
      field !== staffScope && (isOpen ? isSetBySite(one) : true) && !isBlank(record.values[field]),
  );
  const scope = staffScope === undefined ? undefined : fields[staffScope];
  return (
    <Page
      title={title}
      back={backTo(collection)}
      facts={
        <span className="flex flex-wrap gap-x-4">
          <RecordMark moderation={record.moderation} />
          {staffScope !== undefined && scope && (
            <span>
              {text.isNow(
                labelOf(staffScope, scope),
                describe(scope, record.values[staffScope], titles),
              )}
            </span>
          )}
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
            <RecordFields
              collection={name}
              fields={changeable(collection)}
              form={form}
              titles={titles}
            />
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
  const { staffScope, fields } = collection;
  const scope = staffScope === undefined ? undefined : fields[staffScope];
  return staffScope !== undefined && scope?.kind === "reference" ? (
    <NewScopedRecord key={name} collection={collection} name={staffScope} field={scope} />
  ) : (
    <NewRecord key={name} collection={collection} />
  );
}

/** The reference that decides who can work on a new record, with the ones that this person has. */
interface Scope {
  readonly name: string;
  readonly field: Extract<FieldDefinition, { kind: "reference" }>;
}

/** Asks first where this person can add something, so that the only place is chosen already. */
function NewScopedRecord({ collection, ...scope }: Scope & { collection: Collection }) {
  const text = useWords(words);
  const [language] = useSite().languages;
  const asked = { collection: collection.name, to: scope.field.to, language };
  const query = useQuery(destinationsQuery(asked));
  if (query.data?.length)
    return <NewRecord collection={collection} scope={{ ...scope, asked, first: query.data }} />;
  return (
    <Page title={text.newIn(collection.label)} back={backTo(collection)}>
      <Loaded from={query}>
        {() => (
          <div className="max-w-2xl">
            <Notice tone="waiting" title={text.nowhere(labelOf(scope.name, scope.field))}>
              {text.nowhereWhy}
            </Notice>
          </div>
        )}
      </Loaded>
    </Page>
  );
}

interface NewRecordProps {
  collection: Collection;
  scope?: Scope & {
    readonly asked: Destinations;
    /** The newest that they can choose. */
    readonly first: Answer<"records.choices">;
  };
}

function NewRecord({ collection, scope }: NewRecordProps) {
  const { name, label, owned } = collection;
  const text = useWords(words);
  const client = useQueryClient();
  const navigate = useNavigate();
  const fields = editable(collection.fields);
  // The ID stays the same when somebody presses twice, so that nothing is saved twice.
  const [id] = useState(() => crypto.randomUUID());
  const [person, setPerson] = useState<Found | null>(null);
  const [only] = scope?.first.length === 1 ? scope.first : [];
  const [picked, setPicked] = useState<Found | null>(null);
  const [placesLost, setPlacesLost] = useState(0);
  const { values: given = {} } = getRouteApi("/studio/records/$collection/new").useSearch();
  const form = useRecordForm({
    fields,
    saved: {
      ...startsOf(fields),
      ...Object.fromEntries(
        Object.entries(given).filter(([field]) => field in fields && field !== scope?.name),
      ),
      ...(scope && only && { [scope.name]: only.id }),
    },
    required: owned ? [owner] : [],
    send: async (values) => {
      try {
        await api.call("records.create", { collection: name, id, values });
      } catch (error) {
        if (!scope || !(error instanceof StaffRefusal && isLost(error))) throw error;
        await refreshAccess(client);
        setPlacesLost((count) => count + 1);
        const { collections = [] } = client.getQueryData(siteQuery.queryKey) ?? {};
        // Without the form, nothing else on the page could say why.
        if (!collections.some((one) => one.name === name && one.can.create))
          toast.error(text.accessChanged);
        return { mistakes: { [scope.name]: text.placeChanged } };
      }
      await refreshRecords(client);
    },
  });
  const place = scope && readText(form.values[scope.name]);
  const places: readonly Found[] = [
    ...(scope?.first ?? []).map(({ id, title }) => ({ value: id, label: title })),
    ...(picked ? [picked] : []),
  ];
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
          {scope && (
            <PickField
              // What it found before a refusal may not be theirs any more.
              key={placesLost}
              {...form.field(scope.name)}
              label={labelOf(scope.name, scope.field)}
              {...(scope.field.help !== undefined && { hint: scope.field.help })}
              search={searchDestinations(scope.asked)}
              value={places.find(({ value }) => value === place) ?? null}
              onChange={(next) => {
                setPicked(next);
                form.change(scope.name, next?.value ?? null);
              }}
            />
          )}
          <RecordFields
            collection={name}
            fields={scope ? changeable(collection) : fields}
            form={form}
            titles={[]}
          />
        </Form>
      </div>
    </Page>
  );
}
