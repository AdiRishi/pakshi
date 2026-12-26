import type { DatabaseSync } from "node:sqlite";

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

/** Everything that doesn't belong to Cloudflare or to SQLite. */
export const readSchemaSql = `SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL
  AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
  ORDER BY type, name`;

const Items = Schema.Array(
  Schema.Struct({ type: Schema.String, name: Schema.String, sql: Schema.String }),
);
export const readSchema = (database: DatabaseSync): readonly SchemaItem[] =>
  Schema.decodeUnknownSync(Items)(database.prepare(readSchemaSql).all());

const isTable = ({ type }: SchemaItem) => type === "table";
const isVirtual = ({ sql }: SchemaItem) => sql.startsWith("CREATE VIRTUAL TABLE");

/** A virtual table, such as a word index, makes the tables that hold its rows itself. */
export const tableStatements = (schema: readonly SchemaItem[]) => {
  const virtual = schema.filter(isVirtual);
  return schema
    .filter(isTable)
    .filter(({ name }) => !virtual.some((owner) => name.startsWith(`${owner.name}_`)))
    .map(({ sql }) => sql.replace(/^CREATE TABLE /u, "CREATE TABLE IF NOT EXISTS "));
};
export const otherStatements = (schema: readonly SchemaItem[], type: "index" | "trigger") =>
  schema.flatMap((item) => (item.type === type ? [item.sql] : []));

const Columns = Schema.Array(Schema.Struct({ name: Schema.String, pk: Schema.Int }));
const Names = Schema.Array(Schema.Struct({ name: Schema.String }));

/** The tables whose rows are copied, those before others that point at them. */
export function readTables(database: DatabaseSync, without: readonly string[]) {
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

/** Adds rows that come as one JSON text, which has no limit on the number of values. */
export const insertRows = ({ name, columns }: Table) =>
  `INSERT OR IGNORE INTO ${quoted(name)} (${columns.join(", ")})
    SELECT ${columns.map((_, index) => `value ->> ${index}`).join(", ")} FROM json_each(?)`;
