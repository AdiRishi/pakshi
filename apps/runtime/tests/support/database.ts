import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";

/** Does something with the site's database, inside the object that has it. */
export const inDatabase = <A>(work: (sql: SqlStorage) => A) =>
  runInDurableObject(env.OBJECT.get(env.OBJECT.idFromName("site")), (_, { storage }) =>
    work(storage.sql),
  );

/** Runs one statement, and gives its rows. */
export const rows = (statement: string, ...values: readonly (string | number | null)[]) =>
  inDatabase((sql) =>
    sql.exec<Record<string, string | number | null>>(statement, ...values).toArray(),
  );

/** Counts statements and rows read during the operation under test. */
export async function measureDatabaseWork(work: () => Promise<void>) {
  const cursors: { readonly rowsRead: number }[] = [];
  const restore = await inDatabase((sql) => {
    const exec = sql.exec.bind(sql);
    sql.exec = <Row extends Record<string, SqlStorageValue>>(
      query: string,
      ...values: unknown[]
    ) => {
      const cursor = exec<Row>(query, ...values);
      cursors.push(cursor);
      return cursor;
    };
    return () => {
      sql.exec = exec;
    };
  });
  try {
    await work();
    return {
      statements: cursors.length,
      rowsRead: cursors.reduce((sum, { rowsRead }) => sum + rowsRead, 0),
    };
  } finally {
    restore();
  }
}
