import { isGallery } from "@repo/definition";
import { type Json, type StoredFile } from "@repo/definition/wire";
import { Link, type LinkProps } from "@tanstack/react-router";
import clsx from "clsx";
import { ArrowDown, ArrowUp, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { useTableRoom } from "../components/use-width.ts";
import { nameOf, useDescribe, type Titles } from "../fields/describe.ts";
import { isRecording } from "../fields/player.tsx";
import { readFile, readImage, readItems, type Values } from "../fields/values.ts";
import type { Collection } from "../shell/site.ts";
import { mainFilter } from "./main-filter.ts";
import { PlayButton, PlayingNow, usePlaying, type Playing, type Recording } from "./playing.tsx";
import type { ChangeView, ListView } from "./view.ts";

export interface Column<Row> {
  /** The name to sort by, for a column that can be. */
  name: string;
  label: string;
  isSortable: boolean;
  isNumber?: boolean;
  cell: (row: Row) => ReactNode;
  /** What plays from the list, in place of the cell. */
  recordingOf?: ((row: Row) => StoredFile | undefined) | undefined;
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
  /** Something nobody has looked at yet stands out. */
  isNew?: (row: Row) => boolean;
  pictureOf?: ((row: Row) => string | undefined) | undefined;
}

/** A list as a table, or as cards where a table doesn't fit. */
export function Table<Row extends { readonly id: string }>(props: TableProps<Row>) {
  const { t } = useTranslation();
  const hasRoom = useTableRoom();
  const { rows, columns, titleOf, linkTo } = props;
  const recordings = rows.flatMap((row) =>
    columns.flatMap(({ name, label, recordingOf }): Recording[] => {
      const file = recordingOf?.(row);
      if (!file) return [];
      const title = titleOf(row) || t("common.untitled");
      return [{ row: row.id, column: name, file, title, label, opens: linkTo(row) }];
    }),
  );
  const playing = usePlaying(recordings);
  const inRoom = { ...props, recordings, playing };
  return (
    <>
      {hasRoom ? <Wide {...inRoom} /> : <Narrow {...inRoom} />}
      <PlayingNow recordings={recordings} playing={playing} />
    </>
  );
}

interface InRoom<Row> extends TableProps<Row> {
  recordings: readonly Recording[];
  playing: Playing;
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
  isNew,
  pictureOf,
  recordings,
  playing,
}: InRoom<Row>) {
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
          const own = recordings.filter((one) => one.row === row.id);
          return (
            // The link in the first cell covers the row, so that a press anywhere opens it.
            <tr key={row.id} className="border-line hover:bg-wash relative border-b">
              <td className="max-w-[26rem] min-w-40 py-2.5 pr-5 pl-2">
                <span className="flex items-center gap-3">
                  {pictureOf && <Thumbnail url={pictureOf(row)} />}
                  <Link
                    {...linkTo(row)}
                    className={clsx(
                      "line-clamp-2 min-w-0 wrap-anywhere after:absolute after:inset-0",
                      isNew?.(row) === false ? "font-normal" : "font-semibold",
                    )}
                  >
                    {titleOf(row) || t("common.untitled")}
                  </Link>
                </span>
              </td>
              {columns.map((column) => {
                const recording = own.find((one) => one.column === column.name);
                return (
                  <td
                    key={column.name}
                    className={clsx(
                      "max-w-60 py-2.5 pr-5 last:pr-2",
                      column.isNumber && "text-right",
                    )}
                  >
                    {recording ? (
                      <PlayButton recording={recording} playing={playing} />
                    ) : (
                      <span className="line-clamp-2 wrap-anywhere">{column.cell(row)}</span>
                    )}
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
  isNew,
  pictureOf,
  recordings,
  playing,
}: InRoom<Row>) {
  const { t } = useTranslation();
  return (
    <ul aria-label={label} className="divide-line border-line -mx-5 divide-y border-y sm:mx-0">
      {rows.map((row) => {
        const own = recordings.filter((one) => one.row === row.id);
        const [first] = own;
        return (
          <li key={row.id} className="active:bg-wash relative flex items-center gap-3 px-5 py-3.5">
            {first && <PlayButton recording={first} playing={playing} />}
            <Link
              {...linkTo(row)}
              className="flex min-w-0 flex-1 items-center gap-3 -outline-offset-2 after:absolute after:inset-0"
            >
              {pictureOf && <Thumbnail url={pictureOf(row)} />}
              <span className="min-w-0 flex-1">
                <span
                  className={clsx(
                    "line-clamp-2 wrap-anywhere",
                    isNew?.(row) === false ? "font-normal" : "font-semibold",
                  )}
                >
                  {titleOf(row) || t("common.untitled")}
                </span>
                <span className="text-muted-foreground mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5 text-sm">
                  {columns
                    .filter(({ name }) => own.every(({ column }) => column !== name))
                    .slice(0, 3)
                    .map((column) => {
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

const Thumbnail = ({ url }: { url: string | undefined }) => (
  <span className="bg-wash size-11 shrink-0 overflow-hidden rounded-lg">
    {url && <img src={url} alt="" loading="lazy" className="size-full object-cover" />}
  </span>
);

/** Of a field with a picture, or of a list of them. */
const firstPicture = (value: Json | undefined) =>
  readImage(value) ??
  readItems(value)
    .flatMap((item) => Object.values(item))
    .map(readImage)
    .find(Boolean);

interface FieldRow {
  readonly id: string;
  readonly title: string;
  readonly values: Values;
}

/** The columns that fit a collection's fields. The one that says the same as the title is left out. */
export function useFieldColumns<Row extends FieldRow>(
  collection: Pick<Collection, "title" | "columns" | "fields" | "filters" | "waiting">,
  titles: Titles,
  most: number,
) {
  const describe = useDescribe();
  const { title, columns, fields, filters } = collection;
  const text = (name: string, value: Json | undefined) => {
    const field = fields[name];
    return field ? describe(field, value, titles) : "";
  };
  /** The database would sort a reference by its ID, which means nothing to anybody. */
  const isSortable = (name: string) => filters.includes(name) && fields[name]?.kind !== "reference";
  const known = columns.filter((name) => fields[name]);
  const picture = known.find((name) => {
    const field = fields[name];
    return field && (field.kind === "image" || isGallery(field));
  });
  // Where something stands is what people look for first.
  const main = mainFilter(collection)?.[0];
  const shown = known
    .filter((name) => name !== title && name !== picture)
    .toSorted((one, other) => Number(other === main) - Number(one === main))
    .slice(0, most);

  return {
    title: {
      name: title ?? "",
      label: title !== null && fields[title] ? nameOf(title, fields[title]) : "",
      isSortable: title !== null && isSortable(title),
    },
    pictureOf:
      picture === undefined ? undefined : (row: Row) => firstPicture(row.values[picture])?.url,
    columns: shown.flatMap((name): Column<Row>[] => {
      const field = fields[name];
      if (!field) return [];
      return [
        {
          name,
          label: nameOf(name, field),
          isSortable: isSortable(name),
          isNumber: field.kind === "number" || field.kind === "money",
          cell: (row) => text(name, row.values[name]),
          recordingOf:
            field.kind === "file"
              ? (row) => {
                  const file = readFile(row.values[name]);
                  return file && isRecording(file) ? file : undefined;
                }
              : undefined,
        },
      ];
    }),
  };
}
