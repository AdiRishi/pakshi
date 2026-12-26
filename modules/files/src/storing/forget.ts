import type { Database } from "@repo/module/runtime";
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
    ...(removeAt === 0
      ? [
          sql`INSERT OR IGNORE INTO files_erased SELECT object FROM files WHERE ${which}
        UNION ALL SELECT object FROM files_former WHERE file_id IN ${gone}`,
        ]
      : []),
    sql`INSERT INTO files_deleted SELECT object,${removeAt} FROM files_former WHERE file_id IN ${gone}`,
    sql`DELETE FROM files_former WHERE file_id IN ${gone}`,
    sql`INSERT INTO files_deleted SELECT object,${removeAt} FROM files WHERE ${which}`,
    sql`DELETE FROM files WHERE ${which}`,
  ];
};
