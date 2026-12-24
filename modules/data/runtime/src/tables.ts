import {
  buildTables,
  createStoredFields,
  storedFieldsTable,
  type CollectionTable as StoredCollection,
  type Layout,
  type Queryable,
  type Tables as StoredTables,
} from "@repo/collections";
import type { DataOptions } from "@repo/data-contract";
import { snakeCase } from "@repo/fields";
import { sql } from "drizzle-orm";
import { integer, sqliteTable, text, type SQLiteColumnBuilderBase } from "drizzle-orm/sqlite-core";

/** Refusals live only inside the transaction that creates them. */
export const refusals = sqliteTable("data_refusals", {
  commit: text("commit_id").notNull(),
  operation: integer("operation").notNull(),
  reason: text("reason", {
    enum: ["exists", "missing", "conflict", "unmet", "reference"],
  }).notNull(),
  field: text("field"),
});

export const migrations = [
  [
    createStoredFields("data_fields"),
    `CREATE TABLE data_refusals (
      commit_id TEXT NOT NULL, operation INTEGER NOT NULL, reason TEXT NOT NULL, field TEXT
    ) STRICT`,
  ],
] as const;

const systemColumns = {
  id: text("id").primaryKey(),
  version: text("version").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  createKey: text("create_key").unique(),
};

function recordTable(name: string, fields: Readonly<Record<string, SQLiteColumnBuilderBase>>) {
  return sqliteTable(name, { ...fields, ...systemColumns });
}
type RecordTable = ReturnType<typeof recordTable>;

export type CollectionTable = StoredCollection<RecordTable>;
export type Tables = StoredTables<RecordTable>;

const tableName = (collection: string) => "data_" + snakeCase(collection);

export function openTables({ collections }: DataOptions): Tables {
  return buildTables(collections, { tableName, table: recordTable, rowId: ({ id }) => id }, [
    tableName("fields"),
    tableName("refusals"),
  ]);
}

export const layout = (tables: Tables): Layout => ({
  prefix: "data_",
  storedFields: storedFieldsTable("data_fields"),
  tableName,
  columns: [
    `"id" TEXT PRIMARY KEY`,
    `"version" TEXT NOT NULL`,
    `"created_at" TEXT NOT NULL`,
    `"updated_at" TEXT NOT NULL`,
    `"create_key" TEXT UNIQUE`,
  ],
  pointsAt: (collection) => tables.get(collection)?.tableName,
  indexes: (table) => {
    const name = `${table}_newest`;
    const columns = sql`("created_at" DESC, "id" DESC)`;
    return new Map([
      [name, sql`CREATE INDEX ${sql.identifier(name)} ON ${sql.identifier(table)} ${columns}`],
    ]);
  },
  record: "id",
  scopes: [[]],
  tail: ["id"],
  within: () => [],
  enforced: true,
  keepsNested: false,
});

export function queryable(target: CollectionTable): Queryable {
  const { id, createdAt, updatedAt } = target.table;
  return {
    target,
    system: {
      id: { column: id, field: { type: "text" } },
      createdAt: { column: createdAt, field: { type: "datetime" } },
      updatedAt: { column: updatedAt, field: { type: "datetime" } },
    },
  };
}
