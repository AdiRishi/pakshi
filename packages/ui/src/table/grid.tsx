import { Button as BaseButton } from "@ui-sdk/react/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { renderElement, usePart, usePrimitive } from "@ui-sdk/react/primitive";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { ReactNode } from "react";

import type { Action } from "../actions/action.ts";
import { ActionMenu } from "../actions/menu.tsx";
import { useUi } from "../app/context.ts";
import { ToBar } from "./bulk-bar.tsx";
import type { Column, ColumnBase, TitleColumn } from "./column.ts";
import { dataTable } from "./rows.ts";
import { useFitting } from "./use-fitting.ts";
import {
  isSelected,
  nothingSelected,
  selectOnPage,
  type ListView,
  type Selection,
  type Sort,
} from "./view.ts";

interface GridProps<Row> {
  label: string;
  rows: readonly Row[];
  title: TitleColumn<Row>;
  columns: readonly Column<Row>[];
  view: ListView;
  onView: (view: ListView) => void;
  selection: Selection;
  isCounted: boolean;
  /** Missing if there is nothing to do with several rows. */
  onSelect: ((selection: Selection) => void) | undefined;
  /** Of the bar with what to do with those that are chosen. */
  barId: string | undefined;
  actionsOf?: (row: Row) => readonly (readonly Action[])[];
  isLoading?: boolean;
}

/** The rows themselves, as a table, or below each other where a table doesn't fit. */
export function Grid<Row extends { readonly id: string }>({
  label,
  rows,
  title,
  columns,
  view,
  onView,
  selection,
  isCounted,
  onSelect,
  barId,
  actionsOf,
  isLoading = false,
}: GridProps<Row>) {
  const { texts } = useUi();
  const ids = rows.map(({ id }) => id);
  const selected = ids.filter((id) => isSelected(selection, id));
  const table = usePrimitive(dataTable, {
    rows: ids,
    canSelect: !!onSelect && !isLoading,
    canOpen: !!title.linkTo,
    selected,
    onSelectedChange: (chosen) => onSelect?.(selectOnPage(selection, ids, chosen)),
    onSelectMatching: isCounted ? () => onSelect?.({ kind: "matching", except: [] }) : undefined,
    onClear: () => onSelect?.(nothingSelected),
  });
  const { api } = table;
  // Whoever chose the columns wants to see them all, and can move the table to the side.
  const canGo = view.columns ? [] : columns.filter(({ onPhone }) => onPhone === "hidden");
  const fitting = useFitting(
    canGo.map(({ name }) => name),
    rows,
  );
  const isLeftOut = (name: string) => fitting.left.includes(name) || undefined;
  const heading = (column: ColumnBase & HeadingLook) => (
    <Heading
      key={column.name}
      column={column}
      isLeftOut={isLeftOut(column.name)}
      sort={view.sort}
      onSort={(sort) => onView({ ...view, sort })}
    />
  );
  return usePart(
    table,
    "root",
    {},
    {
      ref: fitting.table,
      "aria-label": label,
      "aria-busy": isLoading,
      children: (
        <>
          <thead>
            <tr>
              {onSelect && (
                <th data-agent-hidden>
                  <Checkbox
                    aria-label={texts.table.selectPage}
                    checked={
                      selected.length === ids.length || (selected.length > 0 && "indeterminate")
                    }
                    onCheckedChange={(_, { event }) =>
                      api.selection.toggleAll({ reason: "item-press", event })
                    }
                  >
                    <CheckboxIndicator />
                  </Checkbox>
                  <span aria-hidden>{texts.table.selectPage}</span>
                  {barId !== undefined && <ToBar barId={barId} />}
                </th>
              )}
              {[title, ...columns].map(heading)}
              {actionsOf && (
                <th>
                  <span className="sr-only">{texts.moreActions}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const name = title.textOf(row);
              return (
                <TableRow key={row.id} value={row.id}>
                  {onSelect && (
                    <td data-agent-hidden>
                      <Checkbox
                        aria-label={texts.table.select(
                          [name, title.saysMore?.(row)].filter(Boolean).join(", "),
                        )}
                        checked={selected.includes(row.id)}
                        onCheckedChange={(_, { event }) => {
                          const why = { reason: "item-press", event } as const;
                          if (event && "shiftKey" in event && event.shiftKey) {
                            api.selection.extend(row.id, why);
                          } else api.selection.toggle(row.id, why);
                        }}
                      >
                        <CheckboxIndicator />
                      </Checkbox>
                    </td>
                  )}
                  <th scope="row" data-column={title.name}>
                    <Title title={title} row={row} />
                  </th>
                  {columns.map(({ name: column, label, cell, isNumber, isText, onPhone }) => (
                    <td
                      key={column}
                      data-column={column}
                      data-label={label}
                      data-number={isNumber || undefined}
                      data-text={isText || undefined}
                      data-phone={onPhone ?? "below"}
                      data-left-out={isLeftOut(column)}
                    >
                      {cell(row)}
                    </td>
                  ))}
                  {actionsOf && (
                    <td data-menu>
                      <ActionMenu
                        variant="quiet"
                        label={texts.table.actionsFor(name)}
                        groups={actionsOf(row)}
                      />
                    </td>
                  )}
                </TableRow>
              );
            })}
          </tbody>
        </>
      ),
    },
    "table",
  );
}

function Title<Row>({ title, row }: { title: TitleColumn<Row>; row: Row }) {
  const picture = title.pictureOf?.(row);
  const depth = title.depthOf?.(row) ?? 0;
  const content = (
    <>
      {depth > 0 && (
        <span aria-hidden className="inline-block" style={{ inlineSize: `${depth * 1.5}rem` }} />
      )}
      {title.pictureOf &&
        (picture === undefined ? (
          <span aria-hidden data-picture />
        ) : (
          <img data-picture src={picture} alt="" loading="lazy" />
        ))}
      {title.textOf(row)}
    </>
  );
  return title.linkTo ? renderElement("a", { children: content }, title.linkTo(row)) : content;
}

const TableRow = ({ value, children }: { value: string; children: ReactNode }) =>
  usePart(dataTable, "row", { value }, { children }, "tr");

type HeadingLook = Pick<Column<never>, "isNumber" | "onPhone">;

interface HeadingProps {
  column: ColumnBase & HeadingLook;
  isLeftOut: true | undefined;
  sort: Sort | null;
  onSort: (sort: Sort) => void;
}

function Heading({
  column: { name, label, isNumber, isSortable, onPhone },
  isLeftOut,
  sort,
  onSort,
}: HeadingProps) {
  const isSorted = sort?.by === name;
  const direction = isSorted ? (sort.isDescending ? "descending" : "ascending") : undefined;
  const Arrow = direction === "ascending" ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      // A phone doesn't show the button, whose text is the name otherwise.
      aria-label={label}
      aria-sort={direction}
      data-number={isNumber || undefined}
      data-column={name}
      data-phone={onPhone}
      data-left-out={isLeftOut}
    >
      {isSortable ? (
        <BaseButton
          type="button"
          data-variant="plain"
          onClick={() => onSort({ by: name, isDescending: isSorted && !sort.isDescending })}
        >
          {label}
          <Arrow aria-hidden />
        </BaseButton>
      ) : (
        label
      )}
    </th>
  );
}
