import type { DurableObjectStorage, SqlStorage } from "@cloudflare/workers-types";
import {
  quoted,
  readSchemaSql,
  restoredTable,
  restoringTable,
  rewindingTable,
  snapshotPrefix,
} from "@repo/definition/hosting";

interface Table {
  name: string;
  columns: string[];
  key: string[];
}

interface Cursor {
  table: number;
  after: (number | string)[];
  limit: number;
}

const current = "pakshi/snapshot";
interface Snapshot {
  id: string;
  tables: Table[];
  cursor: Cursor;
  page: number;
  done: boolean;
}

/** The first write to a key saves its old row, or records that there was no such row. */
function watch(sql: SqlStorage, { name, columns, key }: Table, index: number) {
  const shadow = snapshotPrefix + index;
  const original = quoted(name);
  const values = (who: string, names: string[]) =>
    names.map((column) => who + "." + column).join(",");
  const saved = (who: string) => key.map((column) => `${column} = ${who}.${column}`).join(" AND ");
  const absent = (who: string) => `NOT EXISTS (SELECT 1 FROM ${shadow} WHERE ${saved(who)})`;
  const before = `INSERT INTO ${shadow} SELECT 1, ${values("OLD", columns)} WHERE ${absent("OLD")};`;
  const added = `INSERT INTO ${shadow} (_present, ${key.join(", ")}) SELECT 0, ${values("NEW", key)} WHERE ${absent("NEW")};`;
  sql.exec(`CREATE TABLE ${shadow} (_present, ${columns.join(", ")}, PRIMARY KEY (${key.join(", ")})) WITHOUT ROWID;
    CREATE TRIGGER ${shadow}_d AFTER DELETE ON ${original} BEGIN ${before} END;
    CREATE TRIGGER ${shadow}_u AFTER UPDATE ON ${original} BEGIN ${before} ${added} END;
    CREATE TRIGGER ${shadow}_i AFTER INSERT ON ${original} BEGIN ${added} END`);
}

export function discardSnapshot(storage: DurableObjectStorage, id?: string) {
  const snapshot = storage.kv.get<Snapshot>(current);
  if (!snapshot || (id !== undefined && id !== snapshot.id)) return;
  storage.transactionSync(() => {
    for (let i = 0; i < snapshot.tables.length; i++) {
      const name = snapshotPrefix + i;
      storage.sql.exec(`DROP TRIGGER IF EXISTS ${name}_i; DROP TRIGGER IF EXISTS ${name}_d;
        DROP TRIGGER IF EXISTS ${name}_u; DROP TABLE ${name}`);
    }
    storage.kv.delete(current);
  });
}

export function startSnapshot(
  storage: DurableObjectStorage,
  id: string,
  without: readonly string[],
) {
  const { sql } = storage;
  discardSnapshot(storage);
  const schema = sql.exec<{ type: string; name: string; sql: string }>(readSchemaSql).toArray();
  if (schema.some(({ name }) => [restoredTable, restoringTable, rewindingTable].includes(name)))
    throw new Error("The site's records are changing during a restore or rewind.");
  const tables: Table[] = [];
  const virtual = schema.filter((item) => item.sql.startsWith("CREATE VIRTUAL TABLE"));
  for (const item of schema) {
    const { name } = item;
    if (
      item.type !== "table" ||
      without.includes(name) ||
      virtual.some((owner) => name === owner.name || name.startsWith(owner.name + "_"))
    )
      continue;
    const info = sql
      .exec<{ name: string; pk: number }>("SELECT name, pk FROM pragma_table_info(?)", name)
      .toArray();
    const columns = info.map((column) => quoted(column.name));
    const key = info
      .filter((column) => column.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((column) => quoted(column.name));
    // Tables with a rowid can have a nullable primary key. Their rowid is always unique.
    if (!/WITHOUT\s+ROWID/iu.test(item.sql)) {
      columns.unshift("rowid");
      key.splice(0, key.length, "rowid");
    }
    tables.push({ name, columns, key });
  }
  storage.transactionSync(() => {
    tables.forEach((table, i) => watch(sql, table, i));
    storage.kv.put(current, {
      id,
      tables,
      cursor: { table: 0, after: [], limit: batch },
      page: 0,
      done: false,
    } satisfies Snapshot);
  });
  return { schema, tables };
}

const batch = 128;
function read(sql: SqlStorage, { name, columns, key }: Table, cursor: Cursor) {
  const shadow = snapshotPrefix + cursor.table;
  const unchanged = key.map((column) => `prior.${column} = live.${column}`).join(" AND ");
  const bounds = cursor.after.length
    ? `(${key.join(", ")}) > (${key.map(() => "?").join(", ")}) AND`
    : "";
  const order = key.map((column) => columns.indexOf(column) + 1);
  return sql
    .exec(
      `SELECT ${columns.join(", ")} FROM ${quoted(name)} AS live WHERE ${bounds}
      NOT EXISTS (SELECT 1 FROM ${shadow} AS prior WHERE ${unchanged})
    UNION ALL SELECT ${columns.join(", ")} FROM ${shadow} WHERE ${bounds} _present ORDER BY ${order.join(", ")} LIMIT ${cursor.limit}`,
      ...cursor.after,
      ...cursor.after,
    )
    .raw<(string | number | null)[]>();
}

/** A page stays small even after JSON escaping. A single very long row travels alone. */
const pageSize = 2_000_000;
export async function copyPage(
  storage: DurableObjectStorage,
  id: string,
  page: number,
  save: (body: string) => Promise<void>,
) {
  const snapshot = storage.kv.get<Snapshot>(current);
  if (!snapshot || snapshot.id !== id) throw new Error("The snapshot has ended.");
  if (snapshot.page > page) return snapshot.done;
  const { tables, cursor } = snapshot;
  const lines: string[] = [];
  let length = 0;
  while (cursor.table < tables.length && length < pageSize) {
    const table = tables[cursor.table];
    if (!table) break;
    const keys = table.key.map((column) => table.columns.indexOf(column));
    let count = 0;
    for (const row of read(storage.sql, table, cursor)) {
      if (length >= pageSize) continue;
      count++;
      const line = JSON.stringify([cursor.table, row]);
      lines.push(line);
      length += line.length + 1;
      if (length >= pageSize || count === cursor.limit) {
        cursor.after = keys.map((i) => {
          const value = row[i];
          if (value == null) throw new Error("A snapshot key is missing.");
          return value;
        });
      }
    }
    if (length < pageSize && count < cursor.limit) {
      cursor.table++;
      cursor.after = [];
      cursor.limit = batch;
    }
  }
  // Every cursor must finish or SQLite cannot drop the snapshot. Avoid reading many large rows past the page.
  if (length >= pageSize) cursor.limit = Math.min(batch, Math.max(1, lines.length));
  await save(lines.join("\n"));
  const active = storage.kv.get<Snapshot>(current);
  if (!active || active.id !== id) throw new Error("The snapshot has ended.");
  snapshot.page = page + 1;
  snapshot.done = cursor.table === tables.length;
  storage.kv.put(current, snapshot);
  return snapshot.done;
}
