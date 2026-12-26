import { Link, type LinkProps } from "@tanstack/react-router";
import clsx from "clsx";
import { ArrowDown, ArrowUp, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { useTableRoom } from "../components/use-width.ts";
import type { ChangeView, ListView } from "./view.ts";

export interface Column<Row> {
  /** The name to sort by, for a column that can be. */
  name: string;
  label: string;
  isSortable: boolean;
  isNumber?: boolean;
  cell: (row: Row) => ReactNode;
}

interface TableProps<Row> {
  label: string;
  rows: readonly Row[];
  /** What to call a row. It is the link to its page. */
  titleOf: (row: Row) => string;
  title: Pick<Column<Row>, "name" | "label" | "isSortable">;
  linkTo: (row: Row) => LinkProps;
  columns: readonly Column<Row>[];
  view: ListView;
  onView: ChangeView;
}

/** A list as a table, or as cards where a table doesn't fit. */
export function Table<Row extends { readonly id: string }>(props: TableProps<Row>) {
  return useTableRoom() ? <Wide {...props} /> : <Narrow {...props} />;
}

function Wide<Row extends { readonly id: string }>({
  label,
  rows,
  titleOf,
  title,
  linkTo,
  columns,
  view,
  onView,
}: TableProps<Row>) {
  const { t } = useTranslation();
  return (
    <table aria-label={label} className="w-full border-collapse">
      <thead>
        <tr className="border-line border-b">
          <Heading column={title} view={view} onView={onView} />
          {columns.map((column) => (
            <Heading key={column.name} column={column} view={view} onView={onView} />
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          return (
            // The link in the first cell covers the row, so that a press anywhere opens it.
            <tr key={row.id} className="border-line hover:bg-wash relative border-b">
              <td className="max-w-[26rem] min-w-40 py-2.5 pr-5 pl-2">
                <span className="flex items-center gap-3">
                  <Link
                    {...linkTo(row)}
                    className="line-clamp-2 min-w-0 font-semibold wrap-anywhere after:absolute after:inset-0"
                  >
                    {titleOf(row) || t("common.untitled")}
                  </Link>
                </span>
              </td>
              {columns.map((column) => {
                return (
                  <td
                    key={column.name}
                    className={clsx(
                      "max-w-60 py-2.5 pr-5 last:pr-2",
                      column.isNumber && "text-right",
                    )}
                  >
                    <span className="line-clamp-2 wrap-anywhere">{column.cell(row)}</span>
                  </td>
                );
              })}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

interface HeadingProps {
  column: { name: string; label: string; isSortable: boolean; isNumber?: boolean };
  view: ListView;
  onView: ChangeView;
}

function Heading({ column, view, onView }: HeadingProps) {
  const { name, label, isSortable, isNumber } = column;
  const direction = view.sort === name ? "up" : view.sort === `-${name}` ? "down" : undefined;
  const Arrow = direction === "down" ? ArrowDown : ArrowUp;
  return (
    <th
      scope="col"
      aria-sort={
        direction === undefined ? undefined : direction === "up" ? "ascending" : "descending"
      }
      className={clsx(
        "text-muted-foreground py-1.5 pr-5 text-sm font-normal whitespace-nowrap first:pl-2 last:pr-2",
        isNumber ? "text-right" : "text-left",
      )}
    >
      {isSortable ? (
        <button
          type="button"
          onClick={() =>
            onView({
              sort: direction === undefined ? name : direction === "up" ? `-${name}` : undefined,
            })
          }
          className="hover:text-ink group inline-flex min-h-8 items-center gap-1 rounded"
        >
          {label}
          <Arrow
            aria-hidden
            className={clsx(
              "size-3.5",
              direction === undefined && "opacity-0 group-hover:opacity-50 group-focus:opacity-50",
            )}
          />
        </button>
      ) : (
        label
      )}
    </th>
  );
}

function Narrow<Row extends { readonly id: string }>({
  label,
  rows,
  titleOf,
  linkTo,
  columns,
}: TableProps<Row>) {
  const { t } = useTranslation();
  return (
    <ul aria-label={label} className="divide-line border-line -mx-5 divide-y border-y sm:mx-0">
      {rows.map((row) => {
        return (
          <li key={row.id} className="active:bg-wash relative flex items-center gap-3 px-5 py-3.5">
            <Link
              {...linkTo(row)}
              className="flex min-w-0 flex-1 items-center gap-3 -outline-offset-2 after:absolute after:inset-0"
            >
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 font-semibold wrap-anywhere">
                  {titleOf(row) || t("common.untitled")}
                </span>
                <span className="text-muted-foreground mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5 text-sm">
                  {columns.slice(0, 3).map((column) => {
                    const cell = column.cell(row);
                    return (
                      cell && (
                        <span key={column.name} className="line-clamp-1 max-w-full wrap-anywhere">
                          <span className={column.isNumber ? undefined : "sr-only"}>
                            {column.label}:{" "}
                          </span>
                          {cell}
                        </span>
                      )
                    );
                  })}
                </span>
              </span>
              <ChevronRight aria-hidden className="text-control size-4.5 shrink-0" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
