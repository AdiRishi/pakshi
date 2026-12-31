import { Call, Database, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Row } from "../contract/index.ts";
import type { RecordName } from "../contract/records.ts";
import { present } from "../reading/present.ts";
import { columnsOf, readSaved } from "../reading/rows.ts";
import { selectionFor, seenIn } from "../reading/scope.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import { goesWith, pointersOf } from "./deleting.ts";

const readFound = rowsOf(
  Schema.Struct({
    account_id: Schema.NullOr(Schema.String),
    deleted_at: Schema.NullOr(Schema.Int),
  }),
);
const readIds = rowsOf(Schema.Struct({ id: Schema.String }));

export const find = Effect.fnUntraced(function* ({ collection: name, id }: RecordName) {
  const { sql } = yield* Database;
  const collection = yield* findCollection(name);
  const { table, definition } = collection;
  const call = yield* Call;
  const access = selectionFor(collection, "e", call);
  const [row] = yield* readFound(sql`SELECT account_id, deleted_at FROM ${sql(table)} e
    WHERE id = ${id} AND held_until IS NULL AND ${sql.unsafe(access.text, access.values)}`);
  if (!row) return null;
  return {
    isDeleted: row.deleted_at !== null,
    isOwned: definition.owned === true,
    accountId: row.account_id,
  };
});

/** Follows `whenDeleted: "delete"` as whatever deletes them will. */
export const goingWith = Effect.fnUntraced(function* (records: readonly RecordName[]) {
  const { sql } = yield* Database;
  const pointers = pointersOf(yield* Collections.all).filter(
    ({ whenDeleted }) => whenDeleted === "delete",
  );
  const known = new Map(records.map((record) => [`${record.collection} ${record.id}`, record]));
  let latest = records;
  while (latest.length) {
    const next: RecordName[] = [];
    for (const pointer of pointers) {
      const ids = latest.flatMap(({ collection, id }) => (collection === pointer.to ? [id] : []));
      if (!ids.length) continue;
      const collection = pointer.from.name;
      const rows = yield* readIds(sql.unsafe(goesWith(pointer), [JSON.stringify(ids)]));
      for (const { id } of rows) {
        if (known.has(`${collection} ${id}`)) continue;
        known.set(`${collection} ${id}`, { collection, id });
        next.push({ collection, id });
      }
    }
    latest = next;
  }
  return [...known.values()];
});

/** A collection that the site no longer has is left out. */
export const describe = Effect.fnUntraced(function* (records: readonly RecordName[]) {
  const { sql } = yield* Database;
  const collections = yield* Collections.all;
  const names = [...new Set(records.map(({ collection }) => collection))];
  const call = yield* Call;
  const all = yield* Effect.forEach(
    names,
    Effect.fnUntraced(function* (name) {
      const collection = collections.get(name);
      if (!collection) return [];
      const access = selectionFor(collection, "e", call);
      const shown = collection.staffScope
        ? yield* seenIn(collection, { language: null })
        : collection;
      const ids = records.flatMap((record) => (record.collection === name ? [record.id] : []));
      const rows = yield* readSaved(
        sql`SELECT ${sql.literal(columnsOf(shown, "e", true))} FROM ${sql(collection.table)} e
        WHERE ${isOneOf(sql, "e.id", ids)} AND ${sql.unsafe(access.text, access.values)} ORDER BY e.created_at, e.rowid`,
      );
      const values = yield* present(shown, rows, { withPrivate: true, whole: true });
      return [[name, values] as const];
    }),
  );
  return Object.fromEntries(all.flat()) satisfies Readonly<Record<string, readonly Row[]>>;
});
