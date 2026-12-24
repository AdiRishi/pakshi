import type { Database, Statement } from "@pakshi/runtime";
import type { Value } from "@repo/fields";
import { sql, type SQL } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { getTableColumns } from "drizzle-orm/utils";

import type { FieldLinks } from "./tables.js";

type Query = Database["Service"]["db"];

/** Adds a row if the condition holds when the batch runs. Values left out are stored as null. */
export function insertIf(
  db: Query,
  table: SQLiteTable,
  values: Readonly<Record<string, Value | undefined>>,
  condition: SQL,
) {
  const row = Object.entries(getTableColumns(table)).map(
    ([name, column]) =>
      sql`${sql.param((Object.hasOwn(values, name) ? values[name] : null) ?? null, column)}`,
  );
  return db.insert(table).select(sql`SELECT ${sql.join(row, sql`, `)} WHERE ${condition}`);
}

/** Saves the records a reference points at, in the order given. */
export function insertLinks(
  db: Query,
  { table }: FieldLinks,
  record: string,
  targets: readonly Value[],
  condition: SQL,
): Statement {
  return db.insert(table).select(sql`SELECT ${record}, target.key, target.value
    FROM json_each(${JSON.stringify(targets)}) AS target WHERE ${condition}`);
}
