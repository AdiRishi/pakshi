import type { PageAction, PageEntry } from "@pakshi/staff";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import clsx from "clsx";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useClock } from "../clock.ts";
import { Button } from "../components/button.tsx";
import { ExportList } from "../components/export-link.tsx";
import { LoadMore } from "../components/load-more.tsx";
import { Alert, Empty, Loading, LoadFailed } from "../components/states.tsx";
import { TimeZoneNote } from "../components/time-zone-note.tsx";
import { useWide } from "../components/use-wide.ts";
import { readLabel } from "../i18n/index.ts";
import { placesIn, useEntries } from "../shell/entries.ts";
import { SectionPicker } from "../shell/section-picker.tsx";
import { ActionDialog, asksFirst } from "./action-dialog.tsx";
import { PageProvider } from "./data.ts";
import { DetailDialog, EditDialog } from "./edit-dialog.tsx";
import { rowsQuery } from "./queries.ts";
import type { Opened } from "./row-actions.tsx";
import { RowCards } from "./row-cards.tsx";
import { RowTable } from "./row-table.tsx";
import { Toolbar } from "./toolbar.tsx";
import { useListed } from "./use-listed.ts";
import { usePageAction } from "./use-page-action.ts";
import { knownView, momentsIn, queryFor } from "./view.ts";

/** Draws any page that a module describes. */
export function ModulePage() {
  const { module, page: name } = useParams({ from: "/pages/$module/$page" });
  const page = placesIn(useEntries()).find(
    (place): place is PageEntry =>
      place.type === "page" && place.module === module && place.name === name,
  );
  if (!page) return null;
  return (
    <div className="h-full overflow-y-auto">
      <title>{readLabel(page.label)}</title>
      <div className="mx-auto max-w-3xl pt-5 pb-16 lg:pt-10 min-[72rem]:max-w-6xl">
        <div className="mb-4 px-5 empty:hidden">
          <SectionPicker />
        </div>
        <PageProvider key={page.address} value={page}>
          <Rows page={page} />
        </PageProvider>
      </div>
    </div>
  );
}

function Rows({ page }: { page: PageEntry }) {
  const { t } = useTranslation();
  const view = knownView(page, useSearch({ from: "/pages/$module/$page" }));
  const navigate = useNavigate({ from: "/pages/$module/$page" });
  const [adding, setAdding] = useState(false);
  const { timeZone } = useClock();
  const query = useInfiniteQuery({
    ...rowsQuery(page, view, timeZone),
    placeholderData: keepPreviousData,
  });
  const items = query.data?.pages.flatMap((part) => part.items);
  const rows = useListed(page, items ?? []);
  const wide = useWide();
  const [opened, setOpened] = useState<Opened>();
  const close = () => setOpened(undefined);
  const label = readLabel(page.label);
  // Staff can't supply a value that only the site's code may set.
  const canAdd =
    page.can.create &&
    !Object.values(page.fields).some(
      (field) => field.required && field.readOnly && !("default" in field),
    );

  function list() {
    if (!items) {
      if (!query.isError) return <Loading rows={6} />;
      return <LoadFailed error={query.error} retry={() => query.refetch()} />;
    }
    if (!items.length) {
      if (view.where) return <Empty title={t("records.noMatch")} />;
      if (page.empty) return <Empty title={readLabel(page.empty)} />;
      return <Empty title={t("records.empty")} help={t("records.emptyHelp")} />;
    }
    return (
      <div
        className={clsx(
          "mt-3 px-5 transition-opacity lg:px-8",
          query.isPlaceholderData && "opacity-60",
        )}
      >
        {wide ? (
          <RowTable label={label} rows={rows} view={view} onOpen={setOpened} />
        ) : (
          <RowCards rows={rows} onOpen={setOpened} />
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
            {items && items.length > 0 && (
              <ExportList
                module={page.module}
                name={`${page.name}.export`}
                // The same moment as the list, so "today" is the day that staff see.
                query={queryFor(page, view, { now: query.dataUpdatedAt, timeZone })}
              />
            )}
            <PageActions actions={page.actions.filter(({ record }) => !record)} />
            {canAdd && (
              <Button icon={<Plus aria-hidden />} onClick={() => setAdding(true)}>
                {t("records.add")}
              </Button>
            )}
          </div>
        </div>
        <Toolbar
          page={page}
          view={view}
          onChange={(next) => {
            navigate({ to: ".", replace: true, search: next }).catch(reportError);
          }}
        />
      </header>
      <TimeZoneNote
        times={momentsIn(page, view, items ?? [])}
        className="text-muted px-5 pt-4 text-sm lg:px-8"
      />
      {list()}
      <LoadMore query={query} label={t("records.more")} className="px-5 pt-3 lg:px-8" />
      {adding && <EditDialog onClose={() => setAdding(false)} />}
      {opened?.kind === "row" &&
        (page.can.update ? (
          <EditDialog opened={opened} onClose={close} />
        ) : (
          <DetailDialog opened={opened} onClose={close} />
        ))}
      {opened?.kind === "action" && (
        <ActionDialog
          action={opened.action}
          row={opened.row}
          title={opened.title}
          heading={opened.heading}
          onClose={close}
        />
      )}
    </>
  );
}

/** Buttons for what does not start from a row. */
function PageActions({ actions }: { actions: readonly PageAction[] }) {
  const [opened, setOpened] = useState<PageAction>();
  const run = usePageAction(false);
  return (
    <>
      {actions.map((action) => (
        <Button
          key={action.name}
          pending={run.isPending && run.variables.action === action.name}
          disabled={run.isPending}
          onClick={() => {
            run.reset();
            if (asksFirst(action)) setOpened(action);
            else run.mutate({ action: action.name, input: {} });
          }}
        >
          {readLabel(action.label)}
        </Button>
      ))}
      {run.problem && <Alert>{run.problem}</Alert>}
      {opened && <ActionDialog action={opened} onClose={() => setOpened(undefined)} />}
    </>
  );
}
