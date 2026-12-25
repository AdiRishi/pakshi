import { Database } from "@repo/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { type ImportedEntry, normalPath } from "../contract/importing.ts";
import type { EntryName } from "../publishing/draft.ts";
import { pathOf } from "../reading/pages.ts";
import { addressesOf, parseAddresses } from "../reading/rows.ts";
import { Collections } from "../schema/collections.ts";

const pathsOf = ({ languages }: ImportedEntry) =>
  languages.flatMap(({ language, oldPaths }) =>
    oldPaths.map((path) => ({ language, path: normalPath(path) })),
  );

/** Replaces the old addresses of an entry. */
export const keepOldPaths = Effect.fnUntraced(function* (collection: string, entry: ImportedEntry) {
  const { sql } = yield* Database;
  const statements: Statement<object>[] = [
    sql`DELETE FROM pakshi_old_paths WHERE collection = ${collection} AND entry = ${entry.id}`,
  ];
  for (const { path, language } of pathsOf(entry))
    statements.push(
      sql`INSERT OR REPLACE INTO pakshi_old_paths (path, collection, entry, language)
        VALUES (${path}, ${collection}, ${entry.id}, ${language})`,
    );
  return statements;
});

/** Those that lead to another entry already. */
export const findTakenPaths = Effect.fnUntraced(function* (
  { collection }: Pick<EntryName, "collection">,
  entry: ImportedEntry,
) {
  const { sql } = yield* Database;
  const rows = yield* sql<{ path: string }>`SELECT path FROM pakshi_old_paths
    WHERE path IN (SELECT value FROM json_each(${JSON.stringify(pathsOf(entry).map(({ path }) => path))}))
      AND NOT (collection = ${collection} AND entry = ${entry.id})`;
  return rows.map(({ path }) => path);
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
  const [found] = yield* sql<{ collection: string; id: string; language: string }>`
    SELECT collection, entry AS id, language FROM pakshi_old_paths
    WHERE path IN (${whole}, ${bare}) ORDER BY path = ${whole} DESC LIMIT 1`;
  const collection = found && (yield* (yield* Collections).all).get(found.collection);
  if (!collection) return null;
  const [row] = yield* sql.unsafe<{ addresses: string }>(
    `SELECT ${addressesOf(collection, "e")} AS addresses FROM (SELECT ? AS id) e`,
    [found.id],
  );
  const published = parseAddresses(row?.addresses ?? "[]");
  const address = published.find(([language]) => language === found.language) ?? published[0];
  return address ? pathOf(collection, address) : null;
});
