import clsx from "clsx";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import type { Action } from "../actions/action.ts";
import { Button } from "../actions/button.tsx";
import { useUi } from "../app/context.ts";
import { Empty, Failed, Loading, Notice } from "../page/states.tsx";
import { BulkBar } from "./bulk-bar.tsx";
import type { Column, TitleColumn } from "./column.ts";
import { Columns, useTableColumns } from "./columns.tsx";
import { Filters } from "./filters.tsx";
import { Grid } from "./grid.tsx";
import { Search } from "./search.tsx";
import { Tiles, type Tile } from "./tiles.tsx";
import type { Pages } from "./use-cursor-pages.ts";
import {
  countSelected,
  isSelected,
  isViewChanged,
  nothingSelected,
  showsSameRows,
  type Filter,
  type ListView,
  type Selection,
} from "./view.ts";
import { GroupChoice, Views, type ViewsProps } from "./views.tsx";

interface Snapshot {
  readonly selection: Selection;
  readonly seen: string | null;
  readonly total: number;
  readonly revisions: ReadonlyMap<string, number | string>;
}

export interface Selected extends Snapshot {
  readonly count: number;
  /** Lets go of everything, when it is done. */
  readonly clear: () => void;
}

interface Chosen extends Snapshot {
  readonly of: ListView;
  readonly in: string | undefined;
}
/** For whoever opens a row to look at it, and comes back. */
let lastChosen: Chosen | undefined;

interface DataTableProps<Row> extends ViewsProps {
  /** What the rows are, such as "Orders". */
  label: string;
  /** The rows of this page. None yet if it is undefined. */
  rows: readonly Row[] | undefined;
  /** How many the view has on all of its pages, if the server says so. */
  total?: number | undefined;
  /** The server's snapshot of all matching rows, captured when selection starts. */
  seen?: string | null | undefined;
  /** For individual rows, including those selected on earlier pages. */
  revisionOf?: (row: Row) => string | number;
  title: TitleColumn<Row>;
  columns: readonly Column<Row>[];
  /** Shows pictures beside each other in the place of a table, for something that people look for. */
  tile?: Tile<Row>;
  filters?: readonly Filter[];
  /** What somebody can search for, such as "Search by number, name or email". */
  search?: string;
  /**
   * What the rows are the answer to, such as the question to the server. Another one lets go of what
   * somebody chose. The same one still has it when they come back from the page of a row.
   */
  chosenIn?: string;
  /**
   * Another way to look at the same records, such as a calendar. `shown` stands in the place of the
   * table, whose columns, order and ticks aren't there then. `choice` leads from one to the other.
   */
  look?: { readonly choice: ReactNode; readonly shown?: ReactNode } | undefined;
  /** What to do with several rows at once. */
  bulkActions?: (selected: Selected) => readonly Action[];
  /** With more than these, the bar says so in the place of what to do. */
  mostAtOnce?: number;
  actionsOf?: (row: Row) => readonly (readonly Action[])[];
  pages?: Pages;
  /** Whether other rows are on their way, while these still show. */
  isLoading?: boolean;
  error?: Error | null;
  onRetry?: () => void | Promise<void>;
  /** What it says while there is nothing at all, in the first view without a search. */
  empty: { readonly title: string; readonly text?: string; readonly action?: Action };
}

/** A list of records to look through, narrow down and work on. */
export function DataTable<Row extends { readonly id: string }>(props: DataTableProps<Row>) {
  const { texts } = useUi();
  const { label, rows, total, columns, filters = [], view, onView, bulkActions, pages } = props;
  const { chosenIn, look, revisionOf, seen = null } = props;
  const matching = total ?? rows?.length ?? 0;
  const isTable = look?.shown === undefined;
  const [savedChoice, setChosen] = useState<Chosen | undefined>(() =>
    chosenIn !== undefined && lastChosen?.in === chosenIn ? lastChosen : undefined,
  );
  const chosen =
    bulkActions && savedChoice && savedChoice.in === chosenIn && showsSameRows(savedChoice.of, view)
      ? savedChoice
      : undefined;
  if (chosen !== savedChoice) setChosen(undefined);
  const remembered = useRef(savedChoice);
  useEffect(() => {
    if (chosen && chosenIn !== undefined) lastChosen = chosen;
    else if (lastChosen === remembered.current) lastChosen = undefined;
    remembered.current = chosen;
  }, [chosen, chosenIn]);

  const selection = chosen?.selection ?? nothingSelected;
  const count = countSelected(selection, chosen?.total ?? 0);
  const select = (next: Selection) => {
    // The rows of the question before still show for a moment, and don't belong to this one.
    if (props.isLoading) return;
    const previous = chosen?.selection.kind === next.kind ? chosen : undefined;
    const total = previous?.total ?? matching;
    if (countSelected(next, total) === 0) {
      setChosen(undefined);
      return;
    }
    const revisions = new Map<string, number | string>();
    if (revisionOf && next.kind === "rows") {
      const ids = new Set(next.ids);
      for (const row of rows ?? []) if (ids.has(row.id)) revisions.set(row.id, revisionOf(row));
      if (previous)
        for (const [id, revision] of previous.revisions)
          if (ids.has(id)) revisions.set(id, revision);
    }
    setChosen({
      selection: next,
      of: view,
      in: chosenIn,
      seen: previous ? previous.seen : seen,
      total,
      revisions,
    });
  };

  const { visible, hidden } = useTableColumns(rows, columns, view.columns);
  const sorts = [props.title, ...columns]
    .filter(({ isSortable }) => isSortable)
    .map((column) => ({ value: column.name, label: column.label }));
  const saved = props.views.find(({ id }) => id === view.id);
  const isNarrowed = view.search !== "" || Object.keys(view.filters).length > 0;
  const isCounted = total !== undefined || !(pages?.onPrevious || pages?.onNext);

  // Somebody has deleted the whole last page.
  const isPastEnd = rows?.length === 0 && !props.isLoading && pages?.onPrevious !== undefined;
  const goBack = useEffectEvent(() => pages?.onPrevious?.());
  useEffect(() => {
    if (isPastEnd) goBack();
  }, [isPastEnd]);

  const canNarrow = props.search !== undefined || filters.length > 0 || sorts.length > 0;
  const hasOnlyColumnChoice = !canNarrow && !look && props.views.length < 2;

  const id = useId();
  const paging = useRef<Element | null>(null);
  const turnPage = (go: (() => void) | undefined) => {
    const trigger = document.activeElement;
    paging.current = trigger?.matches("button:focus-visible") ? trigger : null;
    go?.();
  };
  useLayoutEffect(() => {
    const trigger = paging.current;
    if (!trigger || props.isLoading) return;
    paging.current = null;
    // A disabled page button drops focus to the body. Don't override a move during the request.
    if (document.activeElement !== trigger && document.activeElement !== document.body) return;
    document
      .getElementById(id)
      ?.querySelector<HTMLElement>(
        ":is(tbody, ul[aria-busy]) :is(a, button, input, [role=checkbox])",
      )
      ?.focus();
  }, [id, rows, props.isLoading]);
  const barId = `${id}-bar`;
  const clear = () => {
    select(nothingSelected);
    document.getElementById(id)?.querySelector<HTMLElement>("[role=checkbox]")?.focus();
  };

  if (saved?.problem) {
    return (
      <div id={id} className="ui-panel ui-list @container">
        <Views {...props} />
        <Empty title={saved.problem.title}>{saved.problem.text}</Empty>
      </div>
    );
  }
  return (
    <div id={id} className="ui-panel ui-list @container">
      {(props.views.length > 1 || props.onSaveView) && <Views {...props} />}
      <div
        className={clsx(
          "flex flex-wrap items-center gap-2 px-(--ui-inset) py-3 print:hidden [.ui-views-row+&]:pt-0.5",
          hasOnlyColumnChoice && "@max-2xl:hidden",
        )}
      >
        <GroupChoice {...props} />
        {props.search !== undefined && (
          <Search
            key={view.id}
            hint={props.search}
            value={view.search}
            onChange={(search) => onView({ ...view, search })}
          />
        )}
        {(filters.length > 0 || (isTable && sorts.length > 0)) && (
          <Filters
            filters={filters}
            sorts={isTable ? sorts : []}
            known={saved?.view.filters ?? {}}
            view={view}
            onView={onView}
          />
        )}
        <div
          className={clsx(
            "ms-auto flex items-center gap-2 empty:hidden",
            !look && "@max-2xl:hidden",
          )}
        >
          {look?.choice}
          {!props.tile && isTable && (
            <div className="@max-2xl:hidden">
              <Columns
                visible={visible}
                hidden={hidden}
                onChange={(next) => onView({ ...view, columns: next })}
              />
            </div>
          )}
        </div>
      </div>
      {look?.shown !== undefined ? (
        <div className="px-(--ui-inset) pb-(--ui-inset)">{look.shown}</div>
      ) : (
        <Rows
          {...props}
          columns={visible}
          selection={selection}
          isCounted={isCounted}
          onSelect={bulkActions && select}
          barId={count > 0 ? barId : undefined}
          startsPanel={hasOnlyColumnChoice}
          isNarrowed={isNarrowed}
        />
      )}
      {isTable && bulkActions && chosen && count > 0 && (
        <BulkBar
          id={barId}
          count={count}
          actions={bulkActions({
            selection,
            count,
            clear,
            seen: chosen.seen,
            total: chosen.total,
            revisions: chosen.revisions,
          })}
          onClear={clear}
          canSelectMatching={
            !props.isLoading &&
            isCounted &&
            selection.kind === "rows" &&
            matching > count &&
            rows !== undefined &&
            rows.every(({ id }) => isSelected(selection, id))
          }
          matching={matching}
          most={props.mostAtOnce ?? Infinity}
          onSelectMatching={() => select({ kind: "matching", except: [] })}
        />
      )}
      {isTable && rows !== undefined && rows.length > 0 && (
        <div className="flex items-center justify-between gap-4 px-(--ui-inset) py-3 print:hidden">
          <p className="text-muted-foreground tabular-nums">
            {isCounted && texts.table.count(rows.length, matching)}
          </p>
          {(pages?.onPrevious || pages?.onNext) && (
            <nav aria-label={texts.table.pages(label)} className="flex gap-2">
              <Button
                label={texts.table.previousPage}
                icon={<ChevronLeft aria-hidden className="rtl:-scale-x-100" />}
                isDisabled={!pages.onPrevious}
                onAction={() => turnPage(pages.onPrevious)}
              />
              <Button
                label={texts.table.nextPage}
                icon={<ChevronRight aria-hidden className="rtl:-scale-x-100" />}
                isDisabled={props.isLoading || !pages.onNext}
                onAction={() => turnPage(pages.onNext)}
              />
            </nav>
          )}
        </div>
      )}
    </div>
  );
}

interface RowsProps<Row> extends DataTableProps<Row> {
  selection: Selection;
  isCounted: boolean;
  onSelect: ((selection: Selection) => void) | undefined;
  barId: string | undefined;
  /** Whether nothing stands above them on a narrow screen. */
  startsPanel: boolean;
  isNarrowed: boolean;
}

function Rows<Row extends { readonly id: string }>(props: RowsProps<Row>) {
  const { texts, explain } = useUi();
  const { rows, error, onRetry, empty, isNarrowed, view, views, onView, isLoading = false } = props;
  if (rows?.length) {
    return (
      <>
        {error && (
          <Notice
            tone="bad"
            actions={onRetry ? [{ label: texts.tryAgain, onAction: onRetry }] : []}
          >
            {explain(error)}
          </Notice>
        )}
        <div
          className={clsx(
            "relative -mt-px overflow-x-auto",
            props.startsPanel && "@max-2xl:rounded-t-panel",
          )}
        >
          {props.tile ? (
            <Tiles {...props} rows={rows} tile={props.tile} />
          ) : (
            <Grid {...props} rows={rows} />
          )}
        </div>
      </>
    );
  }
  if (error) return <Failed error={error} onRetry={onRetry} />;
  if (!rows || isLoading) return <Loading lines={8} />;
  const saved = views.find(({ id }) => id === view.id);
  const done = isViewChanged(view, saved) ? undefined : saved?.empty;
  if (done) return <Empty title={done.title}>{done.text}</Empty>;
  if (!isNarrowed) {
    return (
      <Empty title={empty.title} action={empty.action}>
        {empty.text}
      </Empty>
    );
  }
  return (
    <Empty
      title={texts.table.nothingFound}
      action={{
        label: texts.table.showAll,
        onAction: () => onView({ ...view, search: "", filters: {} }),
      }}
    >
      {texts.table.nothingFoundHint}
    </Empty>
  );
}
