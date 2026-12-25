import { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

export const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** An entry of `sqlite_schema`: a table, an index or a trigger, with the statement that makes it. */
export interface SchemaItem {
  readonly type: string;
  readonly name: string;
  readonly sql: string;
}

export interface Table {
  readonly name: string;
  /** Quoted, in the order in which rows are copied. */
  readonly columns: readonly string[];
  /** Those that identify a row. */
  readonly key: readonly string[];
}

/** What belongs to Cloudflare, to SQLite or to a backup that is running. */
export const readSchemaSql = `SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL
  AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
  AND name NOT LIKE 'pakshi\\_backup\\_%' ESCAPE '\\'
  ORDER BY sql NOT LIKE 'CREATE VIRTUAL%', type, name`;

const Items = Schema.Array(
  Schema.Struct({ type: Schema.String, name: Schema.String, sql: Schema.String }),
);
export const readSchema = (database: DatabaseSync): readonly SchemaItem[] =>
  Schema.decodeUnknownSync(Items)(database.prepare(readSchemaSql).all());

const isTable = ({ type }: SchemaItem) => type === "table";
/** A search index makes some of its tables itself, so they can be there already. */
export const tableStatements = (schema: readonly SchemaItem[]) =>
  schema
    .filter(isTable)
    .map(({ sql }) => sql.replace(/^CREATE (VIRTUAL )?TABLE /u, "CREATE $1TABLE IF NOT EXISTS "));
export const otherStatements = (schema: readonly SchemaItem[], type: "index" | "trigger") =>
  schema.flatMap((item) => (item.type === type ? [item.sql] : []));

const Columns = Schema.Array(Schema.Struct({ name: Schema.String, pk: Schema.Int }));
const Names = Schema.Array(Schema.Struct({ name: Schema.String }));

/** The tables whose rows are copied, those before others that point at them. */
export function readTables(database: DatabaseSync, without: readonly string[]) {
  // The tables of a search index can be made again from the others, and SQLite says which they are.
  const names = Schema.decodeUnknownSync(Names)(
    database
      .prepare(
        `SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'table'
          AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name`,
      )
      .all(),
  )
    .map(({ name }) => name)
    .filter((name) => !without.includes(name));

  const sorted = new Set<string>();
  const add = (name: string, path: readonly string[]) => {
    if (sorted.has(name) || path.includes(name) || !names.includes(name)) return;
    const parents = database
      .prepare(`SELECT DISTINCT "table" AS name FROM pragma_foreign_key_list(?)`)
      .all(name);
    for (const parent of Schema.decodeUnknownSync(Names)(parents))
      add(parent.name, [...path, name]);
    sorted.add(name);
  };
  for (const name of names) add(name, []);

  return [...sorted].map((name): Table => {
    const all = Schema.decodeUnknownSync(Columns)(
      database.prepare("SELECT name, pk FROM pragma_table_info(?)").all(name),
    );
    const columns = all.map((column) => quoted(column.name));
    const key = all
      .filter(({ pk }) => pk > 0)
      .toSorted((a, b) => a.pk - b.pk)
      .map((column) => quoted(column.name));
    return key.length
      ? { name, columns, key }
      : { name, columns: ["rowid", ...columns], key: ["rowid"] };
  });
}

const parts = (count: number, of: string) =>
  Array.from({ length: count }, (_, index) => `${of} ->> ${index}`).join(", ");

/** Adds rows that come as one JSON text, which has no limit on the number of values. */
export const insertRows = ({ name, columns }: Table, otherwise: "REPLACE" | "IGNORE") =>
  `INSERT OR ${otherwise} INTO ${quoted(name)} (${columns.join(", ")})
    SELECT ${parts(columns.length, "value")} FROM json_each(?)`;

export const deleteRows = ({ name, key }: Table) =>
  `DELETE FROM ${quoted(name)} WHERE (${key.join(", ")}) IN
    (SELECT ${parts(key.length, "value")} FROM json_each(?))`;

/** The rows that a log of changes names, as they are now. */
export const selectChanged = ({ name, columns, key }: Table, log: string) =>
  `SELECT ${columns.join(", ")} FROM ${quoted(name)} WHERE (${key.join(", ")}) IN
    (SELECT ${parts(key.length, "key")} FROM ${log} WHERE table_name = ? AND seq <= ?)`;

/** The rows after one, in the order of their key. */
export const selectPage = ({ name, columns, key }: Table, from: "start" | "after") =>
  `SELECT ${columns.join(", ")} FROM ${quoted(name)}
    ${from === "start" ? "" : `WHERE (${key.join(", ")}) > (${key.map(() => "?").join(", ")})`}
    ORDER BY ${key.join(", ")} LIMIT ?`;

/** Notes the key of each row that is written until a time, in seconds. */
export const logChanges = ({ name, key }: Table, log: string, until: number) =>
  (["INSERT", "UPDATE", "DELETE"] as const).map((event) => {
    const note = (row: "OLD" | "NEW") =>
      `INSERT INTO ${log} (table_name, key) VALUES ('${name.replaceAll("'", "''")}',
        json_array(${key.map((column) => `${row}.${column}`).join(", ")}));`;
    return `CREATE TRIGGER ${quoted(`${log}_${name}_${event}`)} AFTER ${event} ON ${quoted(name)}
      WHEN unixepoch() < ${until} BEGIN
      ${event === "INSERT" ? "" : note("OLD")} ${event === "DELETE" ? "" : note("NEW")} END`;
  });
