import { Database, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { Fragment, Statement } from "effect/sql/Statement";

type Sql = Database["Service"]["sql"];

/** Nothing names it any more, also not weakly. */
export const isUnused = (sql: Sql) =>
  sql`NOT EXISTS (SELECT 1 FROM files_used WHERE file_id = files.id)`;

/**
 * Takes files out of the database, with what they were before. The bucket follows, because its
 * names stay in `files_deleted` until they are gone from there.
 */
export const forgetFiles = (
  sql: Sql,
  which: Fragment,
  removeAt: number,
): readonly Statement<object>[] => {
  const gone = sql`(SELECT id FROM files WHERE ${which})`;
  return [
    sql`INSERT INTO files_deleted SELECT object,${removeAt} FROM files_former WHERE file_id IN ${gone}`,
    sql`DELETE FROM files_former WHERE file_id IN ${gone}`,
    sql`INSERT INTO files_deleted SELECT object,${removeAt} FROM files WHERE ${which}`,
    sql`DELETE FROM files WHERE ${which}`,
  ];
};

/**
 * The same for files that somebody has a right to have erased. Their bytes go at once, and a backup
 * from before can't bring them back.
 */
export const eraseFiles = (sql: Sql, which: Fragment): readonly Statement<object>[] => [
  sql`INSERT OR IGNORE INTO files_erased SELECT object FROM files WHERE ${which}
    UNION ALL SELECT object FROM files_former WHERE file_id IN (SELECT id FROM files WHERE ${which})`,
  ...forgetFiles(sql, which, 0),
];

/** A restored record can still name a file erased after the snapshot. Its bytes were never copied. */
export const removeErasedFiles = Effect.gen(function* () {
  const { sql } = yield* Database;
  const erased = sql`SELECT id FROM files_erased`;
  const gone = sql`SELECT id FROM files WHERE object IN (${erased})`;
  yield* sql`DELETE FROM files_moved WHERE public_id IN
    (SELECT public_id FROM files_former WHERE object IN (${erased}))`;
  yield* sql`DELETE FROM files_former WHERE object IN (${erased}) OR file_id IN (${gone})`;
  yield* sql`DELETE FROM files_used WHERE file_id IN (${gone})`;
  yield* sql`DELETE FROM files WHERE object IN (${erased})`;
}).pipe(transaction);
