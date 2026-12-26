import { foldedValues, Stored } from "@repo/fields";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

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
