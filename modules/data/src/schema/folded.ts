import { foldText } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { Stored } from "@repo/fields";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { identifier, literal } from "./text.ts";

/** Keys stay as they are. A group or address has its values inside a list. */
function fold(value: Json): Json {
  if (typeof value === "string") return foldText(value);
  if (Array.isArray(value)) return value.map(fold);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, fold(part)]));
  return value;
}

/** Only the kinds of stored values that a filter or a list looks through. */
export function foldedValues(values: Readonly<Record<string, Json>>) {
  return Object.fromEntries(
    Object.entries(values).flatMap(([key, value]) =>
      /:(text|date|slug|choices|group|address)$/u.test(key) ? [[key, fold(value)]] : [],
    ),
  );
}

export const foldedIn = (table: string) => `pakshi_folded_${table}`;

/** The row holds the only copy. SQLite keeps the trigrams in step with it, even on deletion. */
export function textIndex(table: string) {
  const name = foldedIn(table);
  const index = identifier(name);
  const insert = `INSERT INTO ${index}(rowid, folded) VALUES (new.rowid, new.folded);`;
  const remove = `INSERT INTO ${index}(${index}, rowid, folded) VALUES ('delete', old.rowid, old.folded);`;
  const on = (action: string, when: string, statements: string) =>
    `CREATE TRIGGER ${identifier(name + " " + action)} AFTER ${action} ON ${identifier(table)} ${when}
      BEGIN ${statements} END`;
  return [
    `CREATE VIRTUAL TABLE ${index} USING fts5(folded, content=${literal(table)}, tokenize='trigram case_sensitive 1')`,
    on("INSERT", "", insert),
    on("UPDATE OF folded", "WHEN new.folded <> old.folded", remove + insert),
    on("DELETE", "", remove),
  ];
}

const readDrafts = rowsOf(
  Schema.Struct({
    row: Schema.Int,
    summary: Schema.fromJsonString(Schema.Record(Schema.String, Stored)),
  }),
);
const readRows = rowsOf(
  Schema.StructWithRest(Schema.Struct({ row: Schema.Int, more: Schema.String }), [
    Schema.Record(Schema.String, Schema.Json),
  ]),
);
const parseMore = Schema.decodeUnknownSync(Schema.fromJsonString(Stored));

/** Fills a new index from existing rows without reading all of them into memory at once. */
export const indexExisting = Effect.fnUntraced(function* (table: string) {
  const { sql } = yield* Database;
  let after = 0;
  for (;;) {
    const rows =
      table === "pakshi_entries"
        ? (yield* readDrafts(
            sql`SELECT rowid AS row, summary FROM pakshi_entries WHERE rowid > ${after} ORDER BY rowid LIMIT 100`,
          )).map(({ row, summary }) => ({
            row,
            folded: Object.fromEntries(
              Object.entries(summary).map(([language, values]) => [language, foldedValues(values)]),
            ),
          }))
        : (yield* readRows(
            sql`SELECT rowid AS row, * FROM ${sql(table)} WHERE rowid > ${after} ORDER BY rowid LIMIT 100`,
          )).map(({ row, more, ...values }) => ({
            row,
            folded: foldedValues({ ...parseMore(more), ...values }),
          }));
    for (const { row, folded } of rows) {
      yield* sql`UPDATE ${sql(table)} SET folded = ${JSON.stringify(folded)} WHERE rowid = ${row}`;
      after = row;
    }
    if (rows.length < 100) return;
  }
});
