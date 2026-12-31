import {
  labelOf,
  isGallery,
  isTableField,
  tableColumns,
  type FieldDefinition,
} from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { Mark, type Column, type TitleColumn } from "@repo/ui";

import { useDescribe, type Titles } from "../fields/describe.ts";
import { isRecording } from "../fields/player.tsx";
import { readFile, readImage, readItems, type Values } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import type { Collection } from "../shell/site.ts";
import { canSort } from "./address.ts";
import { mainFilter } from "./main-filter.ts";
import { PlayButton, type Playing } from "./playing.tsx";
import { words } from "./words.ts";

interface FieldRow {
  readonly id: string;
  readonly title: string;
  readonly values: Values;
}

/** What nobody can read in a line. */
const isWide = (field: FieldDefinition) =>
  ["image", "transcript", "privateLink", "blocks"].includes(field.kind) || isGallery(field);

/** Of a field with a picture, or of a list of them. */
const firstPicture = (value: Json | undefined) =>
  readImage(value) ??
  readItems(value)
    .flatMap((item) => Object.values(item))
    .map(readImage)
    .find(Boolean);

interface Options {
  collection: Pick<
    Collection,
    "made" | "title" | "fields" | "columns" | "filters" | "todo" | "views"
  >;
  titles: Titles;
  playing: Playing;
  /** For a list that nobody can sort, such as the deleted ones. */
  isInOneOrder?: boolean;
  /** The saved order also determines which fields fit on a phone. */
  selected?: readonly string[] | null;
  /** How many show before somebody asks for more. */
  usual?: number;
}

/** The columns of a list for its fields. All that fit into a line are there, and the first few show. */
export function useFieldColumns<Row extends FieldRow>({
  collection,
  titles,
  playing,
  isInOneOrder = false,
  selected,
  usual = 4,
}: Options) {
  const text = useWords(words);
  const describe = useDescribe();
  const { made, title, fields, columns, todo } = collection;
  const isForm = made === "form";
  const isSortable = (name: string) => !isInOneOrder && canSort(collection, name);

  const picture = columns.find((name) => {
    const field = fields[name];
    return field && (field.kind === "image" || isGallery(field));
  });
  const main = mainFilter(collection)?.[0];
  // The message itself says more than anything else, although it's too long for other lists.
  const long = Object.entries(fields).find(
    ([, field]) => isForm && field.kind === "text" && field.multiline,
  )?.[0];
  const configured = selected ?? tableColumns(collection.views);
  const first =
    configured ??
    [...Object.keys(todo ?? {}), main, long, ...columns]
      .filter((name) => name !== undefined)
      .filter((name) => made !== "content" || columns.includes(name));
  const order = [...new Set([...first, ...Object.keys(fields)])].filter((name) => {
    const field = fields[name];
    if (!field || !Object.hasOwn(fields, name) || name === title) return false;
    if (name === "answers" && field.kind === "list") return false;
    return made === "content" ? isTableField(made, field) : !isWide(field);
  });

  const cellOf = (name: string, field: FieldDefinition) => (row: Row) => {
    const value = row.values[name];
    const file = field.kind === "file" ? readFile(value) : undefined;
    if (file && isRecording(file)) {
      const about = `${row.title}, ${labelOf(name, field)}`;
      return <PlayButton row={row.id} column={name} about={about} playing={playing} />;
    }
    const said = describe(field, value, titles);
    if (name !== main || !said) return said;
    return <Mark tone={todo?.[name] === value ? "waiting" : "neutral"}>{said}</Mark>;
  };

  const shown = order.flatMap((name, at): Column<Row>[] => {
    const field = fields[name];
    if (!field) return [];
    return [
      {
        name,
        label: labelOf(name, field),
        isSortable: isSortable(name),
        isNumber: field.kind === "number" || field.kind === "money" || field.kind === "amount",
        isText: name === long,
        isExtra: !first.includes(name) || (!configured && at >= usual),
        onPhone: name === main && !configured ? "beside" : at < 3 ? "below" : "hidden",
        cell: cellOf(name, field),
      },
    ];
  });
  const titleField = title === null ? undefined : fields[title];
  const titleColumn: TitleColumn<Row> = {
    name: title ?? "title",
    label: title !== null && titleField ? labelOf(title, titleField) : text.name,
    isSortable: title !== null && isSortable(title),
    textOf: (row) => row.title || text.untitled,
    ...(picture !== undefined && {
      pictureOf: (row: Row) => firstPicture(row.values[picture])?.url,
    }),
  };
  return {
    title: titleColumn,
    columns: shown,
    isSortable,
    /** The columns that something plays in. */
    recordings: shown.filter(({ name }) => fields[name]?.kind === "file"),
  };
}

export const recordingIn = (row: FieldRow, column: string) => {
  const file = readFile(row.values[column]);
  return file && isRecording(file) ? file : undefined;
};
