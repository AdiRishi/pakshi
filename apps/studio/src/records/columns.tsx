import { isGallery, type FieldDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { Mark, useFormat, type Column, type TitleColumn } from "@repo/ui";

import type { Answer } from "../api.ts";
import { nameOf, useDescribe, type Titles } from "../fields/describe.ts";
import { isRecording } from "../fields/player.tsx";
import { readFile, readImage, readItems } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { mainFilter } from "../listing/main-filter.ts";
import { nameOfPerson } from "../people/data.ts";
import type { Collection } from "../shell/site.ts";
import { PlayButton, type Playing } from "./playing.tsx";
import { words } from "./words.ts";

export type Row = Answer<"records.list">["items"][number];

/** How many a table has before somebody asks for more. */
const usual = 4;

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
  collection: Collection;
  titles: Titles;
  playing: Playing;
  isDeleted: boolean;
}

/** The columns of a list. All fields that fit into a line are there, and the first few show. */
export function useColumns({ collection, titles, playing, isDeleted }: Options) {
  const text = useWords(words);
  const describe = useDescribe();
  const { moment } = useFormat();
  const { made, title, fields, filters, columns, waiting, owned } = collection;
  const isForm = made === "form";
  /** The database would sort a reference by its ID, which means nothing to anybody. */
  const isSortable = (name: string) =>
    !isDeleted && filters.includes(name) && fields[name]?.kind !== "reference";

  const picture = columns.find((name) => {
    const field = fields[name];
    return field && (field.kind === "image" || isGallery(field));
  });
  const main = mainFilter(collection)?.[0];
  // The message itself says more than anything else, although it's too long for other lists.
  const long = Object.entries(fields).find(
    ([, field]) => isForm && field.kind === "text" && field.multiline,
  )?.[0];
  const first = [main, long, ...columns].filter((name) => name !== undefined);
  const order = [...new Set([...first, ...Object.keys(fields)])].filter((name) => {
    const field = fields[name];
    return name !== title && name !== "answers" && field && !isWide(field);
  });

  const cellOf = (name: string, field: FieldDefinition) => (row: Row) => {
    const value = row.values[name];
    const file = field.kind === "file" ? readFile(value) : undefined;
    if (file && isRecording(file)) {
      const about = `${row.title}, ${nameOf(name, field)}`;
      return <PlayButton row={row.id} column={name} about={about} playing={playing} />;
    }
    const said = describe(field, value, titles);
    if (name !== main || !said) return said;
    return <Mark tone={waiting?.[name] === value ? "waiting" : "neutral"}>{said}</Mark>;
  };

  const shown = order.flatMap((name, at): Column<Row>[] => {
    const field = fields[name];
    if (!field) return [];
    return [
      {
        name,
        label: nameOf(name, field),
        isSortable: isSortable(name),
        isNumber: field.kind === "number" || field.kind === "money",
        isText: name === long,
        isExtra: at >= usual || !first.includes(name),
        onPhone: name === main ? "beside" : at < 3 ? "below" : "hidden",
        cell: cellOf(name, field),
      },
    ];
  });
  const titleField = title === null ? undefined : fields[title];
  const titleColumn: TitleColumn<Row> = {
    name: title ?? "title",
    label: title !== null && titleField ? nameOf(title, titleField) : text.name,
    isSortable: title !== null && isSortable(title),
    textOf: (row) => row.title || text.untitled,
    ...(picture !== undefined && {
      pictureOf: (row: Row) => firstPicture(row.values[picture])?.url,
    }),
  };
  return {
    title: titleColumn,
    columns: [
      ...shown,
      ...(owned
        ? [
            {
              name: "accountId",
              label: text.belongsTo,
              cell: ({ account }: Row) => (account ? nameOfPerson(account) : ""),
            },
          ]
        : []),
      {
        name: "createdAt",
        label: isDeleted ? text.deletedOn : isForm ? text.sent : text.added,
        isSortable: isSortable("createdAt"),
        cell: ({ createdAt, deletedAt }: Row) => moment(deletedAt ?? createdAt),
      },
    ] satisfies Column<Row>[],
    /** The columns that something plays in. */
    recordings: shown.filter(({ name }) => fields[name]?.kind === "file"),
  };
}

export const recordingIn = (row: Row, column: string) => {
  const file = readFile(row.values[column]);
  return file && isRecording(file) ? file : undefined;
};
