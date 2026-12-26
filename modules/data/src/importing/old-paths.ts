import { Database, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { type ImportedEntry, normalPath } from "../contract/importing.ts";
import { pathOf } from "../reading/pages.ts";
import { addressesOf, parseAddresses } from "../reading/rows.ts";
import { Collections } from "../schema/collections.ts";

const readTaken = rowsOf(
  Schema.Struct({ path: Schema.String, collection: Schema.String, entry: Schema.String }),
);
const readPlace = rowsOf(
  Schema.Struct({ collection: Schema.String, id: Schema.String, language: Schema.String }),
);
const readAddresses = rowsOf(Schema.Struct({ addresses: Schema.String }));

const pathsOf = ({ id, languages }: ImportedEntry) =>
  languages.flatMap(({ language, oldPaths }) =>
    oldPaths.map((path) => ({ id, language, path: normalPath(path) })),
  );

/** Replaces the old addresses of some entries. */
export const keepOldPaths = Effect.fnUntraced(function* (
  collection: string,
  entries: readonly ImportedEntry[],
) {
  const { sql } = yield* Database;
  return [
    sql<object>`DELETE FROM pakshi_old_paths WHERE collection = ${collection} AND ${isOneOf(
      sql,
      "entry",
      entries.map(({ id }) => id),
    )}`,
    sql<object>`INSERT OR REPLACE INTO pakshi_old_paths (path, collection, entry, language)
      SELECT value ->> 'path', ${collection}, value ->> 'id', value ->> 'language'
      FROM json_each(${JSON.stringify(entries.flatMap(pathsOf))})`,
  ];
});

/** Says which paths of an entry lead to another one already. */
export const findTakenPaths = Effect.fnUntraced(function* (
  collection: string,
  entries: readonly ImportedEntry[],
) {
  const { sql } = yield* Database;
  const paths = entries.flatMap(pathsOf).map(({ path }) => path);
  const rows = yield* readTaken(sql`SELECT path, collection, entry FROM pakshi_old_paths
    WHERE ${isOneOf(sql, "path", paths)}`);
  return (entry: ImportedEntry) => {
    const own = new Set(pathsOf(entry).map(({ path }) => path));
    return rows
      .filter((row) => own.has(row.path))
      .filter((row) => row.collection !== collection || row.entry !== entry.id)
      .map(({ path }) => path);
  };
});

/** Finds the page of an entry by where it was on another website. */
export const findMoved = Effect.fn("data.findMoved")(function* ({
  path,
}: {
  readonly path: string;
}) {
  const { sql } = yield* Database;
  const whole = normalPath(path);
  // What a newsletter or an advert adds after the `?` doesn't make it another page.
  const [bare = ""] = whole.split("?");
  const [found] =
    yield* readPlace(sql`SELECT collection, entry AS id, language FROM pakshi_old_paths
    WHERE path IN (${whole}, ${bare}) ORDER BY path = ${whole} DESC LIMIT 1`);
  const collection = found && (yield* (yield* Collections).all).get(found.collection);
  if (!collection) return null;
  const [row] = yield* readAddresses(
    sql.unsafe(`SELECT ${addressesOf(collection, "e")} AS addresses FROM (SELECT ? AS id) e`, [
      found.id,
    ]),
  );
  const published = parseAddresses(row?.addresses ?? "[]");
  const address = published.find(([language]) => language === found.language) ?? published[0];
  return address ? pathOf(collection, address) : null;
});
