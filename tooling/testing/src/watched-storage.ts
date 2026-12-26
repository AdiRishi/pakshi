import type { SqlStorageCursor, SqlStorageValue } from "@cloudflare/workers-types";
import type { SiteStorage } from "@repo/module/runtime";

interface Done {
  /** How many rows SQLite looked at. */
  readonly rowsRead: number;
  readonly wrote: boolean;
}

interface Watcher {
  /** Before a statement that stands alone, or a transaction. It can throw to cut the database off. */
  readonly before?: () => void;
  /** After each of those, when what it wrote is saved. */
  readonly after?: (done: Done) => void;
}

type Row = Record<string, SqlStorageValue>;

/** The real database of the site's object, which tells a test what each piece of work did. */
export function watched(real: SiteStorage, { before, after }: Watcher): SiteStorage {
  let depth = 0;
  let rowsRead = 0;
  let wrote = false;
  const report = () => {
    const done = { rowsRead, wrote };
    rowsRead = 0;
    wrote = false;
    after?.(done);
  };
  /** A cursor knows what it read once somebody has taken its last row. */
  const counted = <Result extends Row>(
    cursor: SqlStorageCursor<Result>,
  ): SqlStorageCursor<Result> => {
    const count = () => {
      rowsRead += cursor.rowsRead;
      wrote ||= cursor.rowsWritten > 0;
      if (depth === 0) report();
    };
    // SAFETY: these are all members of a cursor that Pakshi's code and Effect's client use.
    return {
      columnNames: cursor.columnNames,
      get rowsRead() {
        return cursor.rowsRead;
      },
      get rowsWritten() {
        return cursor.rowsWritten;
      },
      next: () => cursor.next(),
      close: () => cursor.close(),
      toArray() {
        const rows = cursor.toArray();
        count();
        return rows;
      },
      one() {
        const row = cursor.one();
        count();
        return row;
      },
      *raw<Values extends SqlStorageValue[]>() {
        yield* cursor.raw<Values>();
        count();
      },
      [Symbol.iterator]: () => cursor[Symbol.iterator](),
    } as SqlStorageCursor<Result>;
  };
  return {
    sql: {
      exec<Result extends Row>(query: string, ...values: readonly SqlStorageValue[]) {
        if (depth === 0) before?.();
        return counted(real.sql.exec<Result>(query, ...values));
      },
      get databaseSize() {
        return real.sql.databaseSize;
      },
      Cursor: real.sql.Cursor,
      Statement: real.sql.Statement,
    },
    transactionSync: (work) => {
      if (depth === 0) before?.();
      depth += 1;
      try {
        return real.transactionSync(work);
      } catch (error) {
        // Nothing of it was saved.
        rowsRead = 0;
        wrote = false;
        throw error;
      } finally {
        depth -= 1;
        if (depth === 0 && (rowsRead > 0 || wrote)) report();
      }
    },
  };
}
