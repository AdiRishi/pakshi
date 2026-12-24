import type { StaffCollection } from "@pakshi/staff";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Navigate, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import clsx from "clsx";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { recordCollectionsQuery } from "../api.ts";
import { Button } from "../components/button.tsx";
import { LoadMore } from "../components/load-more.tsx";
import { Select } from "../components/select.tsx";
import { Alert, Empty, Loading, LoadFailed } from "../components/states.tsx";
import { useWide } from "../components/use-wide.ts";
import { fieldLabel } from "../content/entries.ts";
import { ActionDialog } from "./action-dialog.tsx";
import { findCollection, type Collections } from "./data.ts";
import { DeleteDialog } from "./delete-dialog.tsx";
import { EditDialog } from "./edit-dialog.tsx";
import { recordsQuery } from "./queries.ts";
import { RecordCards } from "./record-cards.tsx";
import { RecordTable } from "./record-table.tsx";
import type { Action, Opened } from "./row-actions.tsx";
import { Toolbar } from "./toolbar.tsx";
import { useListed } from "./use-listed.ts";
import { useRecordAction } from "./use-record-action.ts";
import { knownView } from "./view.ts";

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
      <div className="mx-auto max-w-3xl pt-5 pb-16 lg:pt-10 min-[72rem]:max-w-6xl">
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
  const view = knownView(collection, useSearch({ from: "/records/$collection" }));
  const navigate = useNavigate({ from: "/records/$collection" });
  const [adding, setAdding] = useState(false);
  const records = useInfiniteQuery({
    ...recordsQuery(collection, view),
    placeholderData: keepPreviousData,
  });
  const items = records.data?.pages.flatMap((page) => page.items);
  const listed = useListed(collection, collections, items ?? []);
  const wide = useWide();
  const [opened, setOpened] = useState<Opened>();
  const close = () => setOpened(undefined);
  // Staff can't supply a value that only the site's code may set.
  const canAdd = !Object.values(collection.fields).some(
    (field) => field.required && field.readOnly && !("default" in field),
  );

  function list() {
    if (!items) {
      if (!records.isError) return <Loading rows={6} />;
      return <LoadFailed error={records.error} retry={() => records.refetch()} />;
    }
    if (!items.length)
      return view.where ? (
        <Empty title={t("records.noMatch")} />
      ) : (
        <Empty title={t("records.empty")} help={t("records.emptyHelp")} />
      );
    return (
      <div
        className={clsx(
          "mt-3 px-5 transition-opacity lg:px-8",
          records.isPlaceholderData && "opacity-60",
        )}
      >
        {wide ? (
          <RecordTable
            label={label}
            collection={collection}
            records={listed}
            view={view}
            onOpen={setOpened}
          />
        ) : (
          <RecordCards collection={collection} records={listed} onOpen={setOpened} />
        )}
      </div>
    );
  }

  return (
    <>
      <header className="grid gap-4 px-5 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <h1 className="truncate text-xl">{label}</h1>
          <div className="flex flex-wrap gap-2">
            <CollectionActions collection={collection} />
            {canAdd && (
              <Button icon={<Plus aria-hidden />} onClick={() => setAdding(true)}>
                {t("records.add")}
              </Button>
            )}
          </div>
        </div>
        <Toolbar
          collection={collection}
          view={view}
          onChange={(next) => {
            navigate({ to: ".", replace: true, search: next }).catch(reportError);
          }}
        />
      </header>
      {list()}
      <LoadMore query={records} label={t("records.more")} className="px-5 pt-3 lg:px-8" />
      {adding && <EditDialog collection={collection} onClose={() => setAdding(false)} />}
      {opened?.kind === "edit" && (
        <EditDialog
          collection={collection}
          opened={opened}
          onClose={close}
          onDelete={() => setOpened({ ...opened, kind: "delete" })}
        />
      )}
      {opened?.kind === "delete" && (
        <DeleteDialog
          collection={collection}
          collections={collections}
          opened={opened}
          onClose={close}
        />
      )}
      {opened?.kind === "action" && (
        <ActionDialog
          collection={collection}
          action={opened.action}
          record={opened.record}
          title={opened.title}
          onClose={close}
        />
      )}
    </>
  );
}

/** Buttons for the site's own code that does not start from a record. */
function CollectionActions({ collection }: { collection: StaffCollection }) {
  const [opened, setOpened] = useState<Action>();
  const run = useRecordAction(collection, false);
  return (
    <>
      {collection.actions
        .filter(({ record }) => !record)
        .map((action) => (
          <Button
            key={action.name}
            pending={run.isPending && run.variables.action === action.name}
            disabled={run.isPending}
            onClick={() => {
              run.reset();
              if (Object.keys(action.input).length) setOpened(action);
              else run.mutate({ action: action.name, input: {} });
            }}
          >
            {action.label}
          </Button>
        ))}
      {run.problem && <Alert>{run.problem}</Alert>}
      {opened && (
        <ActionDialog
          collection={collection}
          action={opened}
          onClose={() => setOpened(undefined)}
        />
      )}
    </>
  );
}
