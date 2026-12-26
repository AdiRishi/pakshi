import { Accounts } from "@repo/accounts";
import { labelOf } from "@repo/definition";
import { asText, type Stored } from "@repo/fields";
import { letOthersIn, staffRefusal } from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../../contract/staff.ts";
import { answersIn } from "../../forms/answers.ts";
import { storedIn, type SavedRow } from "../../reading/rows.ts";
import { fieldsOf } from "../../schema/layout.ts";
import { forStaff } from "../../texts/staff/index.ts";
import { findForRecords } from "../find.ts";
import { columnsOf, sheetName, wordsIn } from "../sheets/columns.ts";
import { type Cell, linesOf, startOfCsv } from "../sheets/csv.ts";
import { readRecords } from "./list.ts";

/** They are all in memory at once. */
const mostRows = 10_000;
const atOnce = 1000;
/** Writing them as text takes longer than reading them. */
const writtenAtOnce = 200;

interface Column {
  readonly heading: string;
  readonly cell: (row: SavedRow, stored: Stored) => Cell;
}
const readEmail = Schema.decodeUnknownOption(Schema.Struct({ email: Schema.String }));

/** Everything in a list as a file that Excel, Numbers and Google Sheets open. */
export const exportRecords = Effect.fn("records.export")(function* (
  input: StaffInput<"records.export">,
) {
  const { seen: collection } = yield* findForRecords(input.collection);
  const { definition } = collection;

  const all: { readonly row: SavedRow; readonly stored: Stored }[] = [];
  let cursor: string | null = null;
  do {
    const page: Effect.Success<ReturnType<typeof readRecords>> = yield* readRecords(collection, {
      ...input,
      limit: atOnce,
      cursor,
    });
    all.push(...page.rows.map((row) => ({ row, stored: storedIn(collection, row) })));
    cursor = page.nextCursor;
    if (all.length > mostRows)
      return yield* staffRefusal("too_many", forStaff.said("rowsAtMost", { most: mostRows }), {
        collection: collection.name,
      });
    yield* letOthersIn;
  } while (cursor !== null);

  const fields = fieldsOf(definition);
  const words = yield* wordsIn(
    fields,
    all.map(({ stored }) => stored),
  );
  const owners = all.flatMap(({ row: { account_id: id } }) => (id == null ? [] : String(id)));
  const accounts = owners.length
    ? yield* (yield* Accounts).describe([...new Set(owners)])
    : new Map();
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
    ...(yield* columnsOf(definition.fields, words)).map(({ heading, cell }) => ({
      heading,
      cell: (_: SavedRow, stored: Stored) => cell(stored),
    })),
    ...(definition.staffQuestions ? answerColumns(all.map(({ stored }) => stored)) : []),
  ];

  let csv = startOfCsv + linesOf([columns.map(({ heading }) => heading)]);
  for (const some of Arr.chunksOf(all, writtenAtOnce)) {
    csv += linesOf(some.map(({ row, stored }) => columns.map(({ cell }) => cell(row, stored))));
    yield* letOthersIn;
  }
  return { name: yield* sheetName(labelOf(collection.name, definition)), csv };
});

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
