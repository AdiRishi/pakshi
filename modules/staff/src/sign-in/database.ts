import type { SqlStorageValue } from "@cloudflare/workers-types";
import type { SiteStorage } from "@repo/module/runtime";

/**
 * The site's database as Better Auth knows one on Cloudflare: by the three methods of a D1 database
 * that it calls. It binds texts, numbers and NULL.
 */
export function forBetterAuth(storage: SiteStorage) {
  const { sql } = storage;
  const run = <Row>(query: string, values: readonly SqlStorageValue[]) => {
    const cursor = sql.exec(query, ...values);
    // SAFETY: Better Auth names the columns of the rows that its own statement returns.
    const results = cursor.toArray() as Row[];
    const wrote = cursor.rowsWritten > 0;
    return {
      results,
      meta: {
        changes: cursor.rowsWritten,
        last_row_id: wrote ? Number(sql.exec("SELECT last_insert_rowid() AS id").one()["id"]) : 0,
      },
    };
  };
  const texts = new WeakMap<object, readonly [query: string, values: readonly SqlStorageValue[]]>();
  const statement = (query: string, values: readonly SqlStorageValue[] = []) => {
    const prepared = {
      bind: (...next: SqlStorageValue[]) => statement(query, next),
      all: async <Row>() => run<Row>(query, values),
    };
    texts.set(prepared, [query, values]);
    return prepared;
  };
  return {
    prepare: (query: string) => statement(query),
    batch: async <Row>(statements: readonly object[]) =>
      storage.transactionSync(() =>
        statements.map((one) => {
          const [query, values] = texts.get(one) ?? ["", []];
          return run<Row>(query, values);
        }),
      ),
    exec: async (query: string) => {
      sql.exec(query);
    },
  };
}
