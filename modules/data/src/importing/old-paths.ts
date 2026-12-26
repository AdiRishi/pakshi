import { isNeverOld, oldPathOf } from "@repo/definition/values";
import { Database, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { ImportedEntry } from "../contract/importing.ts";

const KnownPath = Schema.Struct({
  path: Schema.String,
  collection: Schema.NullOr(Schema.String),
  entry: Schema.NullOr(Schema.String),
  is_staffs: Schema.BooleanFromBit,
  is_given_up: Schema.BooleanFromBit,
});
const readKnown = rowsOf(KnownPath);

const pathsOf = ({ id, languages }: ImportedEntry) =>
  languages.flatMap(({ language, oldPaths }) =>
    oldPaths.map((written) => ({ id, language, written, path: oldPathOf(written) })),
  );

/** Replaces the old addresses of some entries. What staff have written or deleted stays. */
export const keepOldPaths = Effect.fnUntraced(function* (
  collection: string,
  entries: readonly ImportedEntry[],
) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  return [
    sql<object>`DELETE FROM pakshi_old_paths WHERE collection = ${collection}
      AND is_imported AND NOT is_staffs AND ${isOneOf(
        sql,
        "entry",
        entries.map(({ id }) => id),
      )}`,
    sql<object>`INSERT INTO pakshi_old_paths
        (path, collection, entry, language, made_at, is_imported)
      SELECT value ->> 'path', ${collection}, value ->> 'id', value ->> 'language', ${now}, 1
      FROM json_each(${JSON.stringify(entries.flatMap(pathsOf))}) WHERE true
      ON CONFLICT (path) DO NOTHING`,
  ];
});

/** Says of an entry which of its old addresses can't be, and which ones staff have decided about. */
export const checkOldPaths = Effect.fnUntraced(function* (
  collection: string,
  entries: readonly ImportedEntry[],
) {
  const { sql } = yield* Database;
  const paths = entries.flatMap(pathsOf).map(({ path }) => path);
  const rows = yield* readKnown(sql`
    SELECT path, collection, entry, is_staffs, is_given_up FROM pakshi_old_paths
    WHERE ${isOneOf(sql, "path", paths)}`);
  const known = new Map(rows.map((row) => [row.path, row]));
  return (entry: ImportedEntry) => {
    const found = pathsOf(entry).map(({ path, written }) => ({
      path,
      written,
      row: known.get(path),
    }));
    const isElsewhere = (row: typeof KnownPath.Type) =>
      row.collection !== collection || row.entry !== entry.id;
    return {
      problems: found.flatMap(({ path, written, row }) => {
        if (isNeverOld(path))
          return [`${written} can't be an old address, because the site has it.`];
        return row && !row.is_staffs && isElsewhere(row)
          ? [`The old address ${written} leads to another entry already.`]
          : [];
      }),
      remarks: found.flatMap(({ written, row }) => {
        if (!row?.is_staffs) return [];
        if (row.is_given_up)
          return [`Staff have deleted the old address ${written}, so it stays deleted.`];
        return isElsewhere(row)
          ? [`Staff lead the old address ${written} to something else, so it stays as it is.`]
          : [];
      }),
    };
  };
});
