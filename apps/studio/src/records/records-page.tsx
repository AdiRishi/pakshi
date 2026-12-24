import type { StaffCollection, StoredRecord } from "@pakshi/staff";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Navigate, useNavigate, useParams } from "@tanstack/react-router";
import { Pencil, Plus } from "lucide-react";
import { useDeferredValue, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { recordCollectionsQuery } from "../api.ts";
import { Button, IconButton } from "../components/button.tsx";
import { Select } from "../components/select.tsx";
import { Alert, Empty, Loading, LoadFailed } from "../components/states.tsx";
import { fieldLabel } from "../content/entries.ts";
import type { InputOf } from "../content/inputs.ts";
import { usePlainText } from "../content/plain-text.ts";
import { formatMoment } from "../format.ts";
import { useLocale } from "../i18n/index.ts";
import { ActionDialog } from "./action-dialog.tsx";
import {
  filterBy,
  findCollection,
  privateReferences,
  recordInputs,
  recordTitle,
  type Collections,
} from "./data.ts";
import { EditDialog } from "./edit-dialog.tsx";
import { FilterFields, type Filter } from "./filter.tsx";
import { PublishedTitles } from "./published.tsx";
import { recordsQuery } from "./queries.ts";
import { useRecordAction } from "./use-record-action.ts";

export function RecordsPage() {
  const { t } = useTranslation();
  const { collection } = useParams({ strict: false });
  const navigate = useNavigate();
  const { data: collections, ...query } = useQuery(recordCollectionsQuery);

  if (!collections) {
    if (!query.isError) return <Loading rows={6} />;
    return <LoadFailed error={query.error} retry={() => query.refetch()} />;
  }
  const [first] = collections;
  if (!first) return <Empty title={t("records.none")} help={t("records.noneHelp")} />;
  if (collection === undefined) {
    return <Navigate to="/records/$collection" params={{ collection: first.name }} replace />;
  }
  const shown = findCollection(collections, collection);
  if (!shown) return <Empty title={t("error.notFound")} />;
  const label = fieldLabel(shown.name, shown);

  return (
    <div className="h-full overflow-y-auto">
      <title>{label}</title>
      <div className="mx-auto max-w-3xl pt-5 pb-16 lg:pt-10">
        {collections.length > 1 && (
          <div className="mb-4 px-5 lg:hidden">
            <Select
              aria-label={t("records.collection")}
              value={collection}
              onChange={({ target }) => {
                navigate({
                  to: "/records/$collection",
                  params: { collection: target.value },
                }).catch(reportError);
              }}
            >
              {collections.map((option) => (
                <option key={option.name} value={option.name}>
                  {fieldLabel(option.name, option)}
                </option>
              ))}
            </Select>
          </div>
        )}
        <Records key={collection} label={label} collection={shown} collections={collections} />
      </div>
    </div>
  );
}

interface RecordsProps {
  label: string;
  collection: StaffCollection;
  collections: Collections;
}

function Records({ label, collection, collections }: RecordsProps) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState<Filter>();
  const where = useDeferredValue(filter && filterBy(filter.name, filter.input));
  const records = useInfiniteQuery(
    recordsQuery({
      collection: collection.name,
      include: privateReferences(collection, collections),
      ...(where && { where }),
    }),
  );
  const items = records.data?.pages.flatMap((page) => page.items);
  // Staff can't supply a value that only the site's code may set.
  const canAdd = !Object.values(collection.fields).some(
    (field) => field.required && field.readOnly && !("default" in field),
  );

  function list() {
    if (records.isRefetchError || (!items && records.isError))
      return <LoadFailed error={records.error} retry={() => records.refetch()} />;
    if (!items) return <Loading rows={6} />;
    if (!items.length)
      return where ? (
        <Empty title={t("records.noMatch")} />
      ) : (
        <Empty title={t("records.empty")} help={t("records.emptyHelp")} />
      );
    return (
      <ul className="mt-3 px-5 lg:px-8">
        {items.map((record) => (
          <Record
            key={record.id}
            record={record}
            collection={collection}
            collections={collections}
          />
        ))}
      </ul>
    );
  }

  return (
    <>
      <header className="grid gap-4 px-5 lg:px-8">
        <div className="flex items-center justify-between gap-4">
          <h1 className="truncate text-xl">{label}</h1>
          {canAdd && (
            <Button icon={<Plus aria-hidden />} onClick={() => setAdding(true)}>
              {t("records.add")}
            </Button>
          )}
        </div>
        <FilterFields collection={collection} filter={filter} onChange={setFilter} />
      </header>
      {list()}
      {records.hasNextPage && (
        <div className="px-5 pt-3 lg:px-8">
          <Button
            pending={records.isFetchingNextPage}
            onClick={() => {
              records.fetchNextPage().catch(reportError);
            }}
          >
            {t("records.more")}
          </Button>
        </div>
      )}
      {adding && <EditDialog collection={collection} onClose={() => setAdding(false)} />}
    </>
  );
}

/** The list refreshes behind a dialog, so the dialog keeps the version that staff opened. */
type Opened = { record: StoredRecord } & (
  | { kind: "edit" }
  | { kind: "action"; action: StaffCollection["actions"][number] }
);

interface RecordProps {
  record: StoredRecord;
  collection: StaffCollection;
  collections: Collections;
}

function Record({ record, collection, collections }: RecordProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [opened, setOpened] = useState<Opened>();
  const run = useRecordAction(collection, opened !== undefined);
  const details = useDetails(collection, collections);
  const created = formatMoment(Date.parse(record.createdAt), locale, "medium");
  const title = recordTitle(collection, record) || created;
  const close = () => setOpened(undefined);

  return (
    <li className="border-line grid gap-3 border-b py-5 last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            id={titleId}
            ref={heading}
            tabIndex={-1}
            className="text-base font-medium wrap-anywhere outline-none"
          >
            {title}
          </h2>
          <p className="text-muted">{t("records.created", { when: created })}</p>
        </div>
        <IconButton
          label={t("records.editName", { record: title })}
          onClick={() => setOpened({ kind: "edit", record })}
        >
          <Pencil aria-hidden />
        </IconButton>
      </div>
      <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)]">
        {details(record, title).map(({ name, label, text }) => (
          <div key={name} className="grid sm:col-span-2 sm:grid-cols-subgrid">
            <dt className="text-muted">{label}</dt>
            <dd className="wrap-anywhere whitespace-pre-line">{text}</dd>
          </div>
        ))}
      </dl>
      {run.problem && !opened && <Alert>{run.problem}</Alert>}
      {collection.actions.length > 0 && (
        <fieldset aria-labelledby={titleId} className="flex min-w-0 flex-wrap gap-2">
          {collection.actions.map((action) => (
            <Button
              key={action.name}
              pending={run.isPending && run.variables.action === action.name}
              disabled={run.isPending}
              onClick={() => {
                run.reset();
                if (Object.keys(action.input).length) setOpened({ kind: "action", action, record });
                else
                  run.mutate(
                    { record, action: action.name, input: {} },
                    { onSettled: () => heading.current?.focus() },
                  );
              }}
            >
              {action.label}
            </Button>
          ))}
        </fieldset>
      )}
      {opened?.kind === "edit" && (
        <EditDialog collection={collection} record={opened.record} onClose={close} />
      )}
      {opened?.kind === "action" && (
        <ActionDialog
          action={opened.action}
          record={opened.record}
          title={title}
          run={run}
          onClose={close}
        />
      )}
    </li>
  );
}

/** Reads every field that has a value, naming the records a reference points at. */
function useDetails(collection: StaffCollection, collections: Collections) {
  const plainText = usePlainText();
  function referenced(record: StoredRecord, name: string, input: InputOf<"reference">) {
    const { collection: owner } = input.field;
    const target = findCollection(collections, owner);
    if (!target)
      return input.value.length > 0 && <PublishedTitles collection={owner} ids={input.value} />;
    const value = record[name];
    const title =
      value instanceof Object && !Array.isArray(value)
        ? recordTitle(target, Object.fromEntries(Object.entries(value)))
        : "";
    return title || input.value.join(", ");
  }
  return (record: StoredRecord, title: string) =>
    Object.entries(recordInputs(collection, record)).flatMap(([name, input]) => {
      const text = input.type === "reference" ? referenced(record, name, input) : plainText(input);
      return text && text !== title ? [{ name, label: fieldLabel(name, input.field), text }] : [];
    });
}
