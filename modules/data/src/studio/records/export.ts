import { Accounts, nameOf } from "@repo/accounts";
import { labelOf } from "@repo/definition";
import { asText, type Stored } from "@repo/fields";
import {
  type Cell,
  letOthersIn,
  linesOf,
  mayDo,
  rightsBehind,
  staffRefusal,
  startOfCsv,
  checkDownload,
} from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";

import type { StaffInput } from "../../contract/staff.ts";
import { answersIn } from "../../forms/answers.ts";
import { questionsOf } from "../../forms/questions.ts";
import { answerPrefix } from "../../forms/read-form.ts";
import { storedIn, type SavedRow } from "../../reading/rows.ts";
import { fieldsOf } from "../../schema/layout.ts";
import { forStaff } from "../../texts/staff/index.ts";
import { findForRecords } from "../find.ts";
import { columnsOf, sheetName, wordsIn } from "../sheets/columns.ts";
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
  yield* checkDownload(all.length);

  const fields = fieldsOf(definition);
  const words = yield* wordsIn(
    fields,
    all.map(({ stored }) => stored),
  );
  const owners = all.flatMap(({ row: { account_id: id } }) => (id == null ? [] : String(id)));
  const accounts = yield* (yield* Accounts).describe([...new Set(owners)]);
  const seesPeople = mayDo(yield* rightsBehind, "people.read");
  const time = (at: SavedRow[string] | undefined) =>
    asText({ kind: "datetime" }, at ?? null, words);

  const isForm = definition.made === "form";
  const columns: readonly Column[] = [
    { heading: isForm ? "Sent" : "Created", cell: (row) => time(row.created_at) },
    ...(definition.owned
      ? [
          {
            heading: "Account",
            cell: (row: SavedRow) => {
              const id = String(row.account_id ?? "");
              const owner = accounts.get(id);
              if (!owner) return id;
              return seesPeople ? (owner.email ?? nameOf(owner)) : (owner.name ?? "");
            },
          },
        ]
      : []),
    ...(yield* columnsOf(definition.fields, words)).map(({ heading, cell }) => ({
      heading,
      cell: (_: SavedRow, stored: Stored) => cell(stored),
    })),
    ...(definition.staffQuestions ? yield* answerColumns(collection.name, all) : []),
  ];

  let csv = startOfCsv + linesOf([headingsOf(columns)]);
  for (const some of Arr.chunksOf(all, writtenAtOnce)) {
    csv += linesOf(some.map(({ row, stored }) => columns.map(({ cell }) => cell(row, stored))));
    yield* letOthersIn;
  }
  return { name: yield* sheetName(labelOf(collection.name, definition)), csv };
});

function headingsOf(columns: readonly Column[]) {
  const reserved = new Set(columns.map(({ heading }) => heading));
  const next = new Map<string, number>();
  return columns.map(({ heading }) => {
    let suffix = next.get(heading);
    if (suffix === undefined) {
      next.set(heading, 2);
      return heading;
    }
    while (reserved.has(`${heading} (${suffix})`)) suffix++;
    next.set(heading, suffix + 1);
    return `${heading} (${suffix})`;
  });
}

/** Keep the wording at submission and use the question ID even when earlier answers are blank. */
const answerColumns = Effect.fnUntraced(function* (
  form: string,
  all: readonly { readonly row: SavedRow; readonly stored: Stored }[],
) {
  const { [form]: questions = [] } = yield* questionsOf({ forms: [form] });
  const columns = new Map<string, { heading: string; values: Map<Stored, string> }>();
  const columnFor = (question: string, id: string | number) => {
    const key = JSON.stringify([question, id]);
    const column = columns.get(key) ?? { heading: question, values: new Map<Stored, string>() };
    columns.set(key, column);
    return column;
  };
  for (const { id, field } of questions) columnFor(field.label, answerPrefix + id);
  // Retired questions also keep their columns when staff reverse the sort.
  for (const { stored } of all.toSorted(
    (a, b) =>
      Number(a.row.created_at) - Number(b.row.created_at) ||
      String(a.row.id).localeCompare(String(b.row.id)),
  )) {
    const occurrences = new Map<string, number>();
    for (const { id, question, answer } of answersIn(stored)) {
      // Site code can also write a list of answers without staff question IDs.
      const occurrence = occurrences.get(question) ?? 0;
      occurrences.set(question, occurrence + 1);
      columnFor(question, id?.startsWith(answerPrefix) ? id : occurrence).values.set(
        stored,
        answer,
      );
    }
  }
  return [...columns.values()]
    .filter(({ values }) => values.size)
    .map(({ heading, values }): Column => ({
      heading,
      cell: (_, stored) => values.get(stored) ?? "",
    }));
});
