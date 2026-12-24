import type { Database } from "@pakshi/runtime";
import {
  buildTables,
  createStoredFields,
  fieldOfKey,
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
import * as Effect from "effect/Effect";

/** Refusals live only inside the transaction that creates them. */
export const refusals = sqliteTable("data_refusals", {
  commit: text("commit_id").notNull(),
  operation: integer("operation").notNull(),
  reason: text("reason", {
    enum: ["exists", "missing", "conflict", "unmet", "reference", "media", "min", "max"],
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

export function openTables({ collections }: Pick<DataOptions, "collections">): Tables {
  return buildTables(collections, { tableName, table: recordTable, rowId: ({ id }) => id }, [
    tableName("fields"),
    tableName("refusals"),
  ]);
}

const storedFields = storedFieldsTable("data_fields");

/** Every field that a collection has ever stored, also after a rollback to a release without it. */
export const openStored = Effect.fnUntraced(function* ({ db, run }: Database["Service"]) {
  const known = Map.groupBy(yield* run(db.select().from(storedFields)), (row) => row.collection);
  const collections = [...known].map(([collection, rows]) => [
    collection,
    {
      fields: Object.fromEntries(
        rows.map(({ key, definition }) => [fieldOfKey(key, definition), definition]),
      ),
    },
  ]);
  return openTables({ collections: Object.fromEntries(collections) });
});

export const layout = (tables: Tables): Layout => ({
  prefix: "data_",
  storedFields,
  tableName,
  columns: [
    `"id" TEXT PRIMARY KEY`,
    `"version" TEXT NOT NULL`,
    `"created_at" TEXT NOT NULL`,
    `"updated_at" TEXT NOT NULL`,
    `"create_key" TEXT UNIQUE`,
  ],
  pointsAt: (collection) => tables.get(collection)?.tableName,
  indexes: {
    newest: (name, table) => sql`CREATE INDEX ${name} ON ${table} ("created_at" DESC, "id" DESC)`,
  },
  record: "id",
  scopes: () => [[]],
  tail: ["id"],
  within: () => [],
  enforced: true,
  keepsNested: false,
  dropped: "keep it with internal: true, which hides it from staff",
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
