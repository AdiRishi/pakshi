import { Accounts } from "@repo/accounts";
import { decimalsOf, labelOf, type FieldDefinition } from "@repo/definition";
import { asText, filesIn, keyOf, type Stored, storedOr } from "@repo/fields";
import { Files } from "@repo/files";
import { Call, staffRefusal } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../../contract/staff.ts";
import { answersIn } from "../../forms/answers.ts";
import { storedIn, type SavedRow } from "../../reading/rows.ts";
import { Collections } from "../../schema/collections.ts";
import { fieldsOf } from "../../schema/layout.ts";
import { referencesIn } from "../../titles/references.ts";
import { titlesOf } from "../../titles/title.ts";
import { findForRecords } from "../find.ts";
import { toCsv, type Cell } from "./csv.ts";
import { readRecords } from "./list.ts";

/** They are all in memory at once. */
const mostRows = 10_000;
const atOnce = 1000;

interface Column {
  readonly heading: string;
  readonly cell: (row: SavedRow, stored: Stored) => Cell;
}
const readEmail = Schema.decodeUnknownOption(Schema.Struct({ email: Schema.String }));

/** Everything in a list as a file that Excel, Numbers and Google Sheets open. */
export const exportRecords = Effect.fn("records.export")(function* (
  input: StaffInput<"records.export">,
) {
  const collection = yield* findForRecords(input.collection);
  const { definition } = collection;
  const { timeZone, languages } = (yield* Call).release.definition;

  const rows: SavedRow[] = [];
  let cursor: string | null = null;
  do {
    const page: Effect.Success<ReturnType<typeof readRecords>> = yield* readRecords(collection, {
      ...input,
      limit: atOnce,
      cursor,
    });
    rows.push(...page.rows);
    cursor = page.nextCursor;
    if (rows.length > mostRows)
      return yield* staffRefusal(
        "too_many",
        {
          en: `A file can have ${mostRows.toLocaleString("en")} rows. Narrow the list with a filter, for example by date.`,
          fr: `Un fichier peut avoir ${mostRows.toLocaleString("fr")} lignes. Réduisez la liste avec un filtre, par exemple par date.`,
        },
        { collection: collection.name },
      );
  } while (cursor !== null);

  const fields = fieldsOf(definition);
  const all = rows.map((row) => ({ row, stored: storedIn(collection, row) }));
  const collections = yield* (yield* Collections).all;
  const references = all.flatMap(({ stored }) => referencesIn(fields, stored));
  const titles = yield* titlesOf(collections, references, languages[0]);
  const fileIds = all.flatMap(({ stored }) => filesIn(fields, stored, true).map(({ id }) => id));
  const files = yield* (yield* Files).describe([...new Set(fileIds)], { private: true });
  const names = new Map([
    ...titles.map(({ id, title }) => [id, title] as const),
    ...[...files].map(([id, { name }]) => [id, name] as const),
  ]);
  const owners = rows.flatMap(({ account_id: id }) => (id == null ? [] : String(id)));
  const accounts = owners.length
    ? yield* (yield* Accounts).describe([...new Set(owners)])
    : new Map();
  const words = { timeZone, nameOf: (id: string) => names.get(id) };
  const time = (at: SavedRow[string] | undefined) =>
    asText({ kind: "datetime" }, at ?? null, words);

  const isForm = definition.made === "form";
  const columns: readonly Column[] = [
    { heading: isForm ? "Sent" : "Created", cell: (row) => time(row.created_at) },
    ...(definition.owned
      ? [
          {
            heading: "Account",
            cell: (row: SavedRow) =>
              Option.match(readEmail(accounts.get(String(row.account_id))), {
                onNone: () => String(row.account_id ?? ""),
                onSome: ({ email }) => email,
              }),
          },
        ]
      : []),
    ...Object.entries(definition.fields).flatMap(([name, field]) => columnFor(name, field, words)),
    ...(definition.staffQuestions ? answerColumns(all.map(({ stored }) => stored)) : []),
    ...(isForm
      ? [
          { heading: "Handled", cell: (row: SavedRow) => time(row.handled_at) },
          { heading: "Handled by", cell: (row: SavedRow) => String(row.handled_by ?? "") },
        ]
      : []),
  ];

  const today = DateTime.makeZonedUnsafe(yield* Clock.currentTimeMillis, { timeZone });
  return {
    name: `${labelOf(collection.name, definition)} ${DateTime.formatIsoDate(today)}.csv`,
    csv: toCsv([
      columns.map(({ heading }) => heading),
      ...all.map(({ row, stored }) => columns.map(({ cell }) => cell(row, stored))),
    ]),
  };
});

/** A private link opens somebody's record, so it isn't in a file that people send around. */
function columnFor(
  name: string,
  field: FieldDefinition,
  words: Parameters<typeof asText>[2],
): readonly Column[] {
  if (field.kind === "privateLink" || field.kind === "blocks") return [];
  const heading = labelOf(name, field);
  const valueIn = (stored: Stored) => stored[keyOf(name, field)] ?? storedOr(name, field, stored);
  if (field.kind === "number")
    return [
      { heading, cell: (_, stored) => (valueIn(stored) === null ? "" : Number(valueIn(stored))) },
    ];
  if (field.kind === "money")
    return [
      {
        heading: `${heading} (${field.currency})`,
        cell: (_, stored) =>
          valueIn(stored) === null
            ? ""
            : Number(valueIn(stored)) / 10 ** decimalsOf(field.currency),
      },
    ];
  return [{ heading, cell: (_, stored) => asText(field, valueIn(stored), words) }];
}

/** One column for each question that anybody was ever asked. */
function answerColumns(all: readonly Stored[]): readonly Column[] {
  const questions = new Set(
    all.flatMap((stored) => answersIn(stored).map(({ question }) => question)),
  );
  return [...questions].map((question) => ({
    heading: question,
    cell: (_, stored) => answersIn(stored).find((one) => one.question === question)?.answer ?? "",
  }));
}
