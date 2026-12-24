import type { DataCollection, DataOptions, Scalar } from "@repo/data-contract";
import { defaultOf, storageKey, type Field, type Fields } from "@repo/fields";
import { sql, type SQLWrapper } from "drizzle-orm";
import {
  integer,
  real,
  sqliteTable,
  text,
  type SQLiteColumn,
  type SQLiteColumnBuilderBase,
} from "drizzle-orm/sqlite-core";
import { getTableColumns } from "drizzle-orm/utils";

/** Refusals live only inside the transaction that creates them. */
export const refusals = sqliteTable("data_refusals", {
  commit: text("commit_id").notNull(),
  operation: integer("operation").notNull(),
  reason: text("reason", {
    enum: ["exists", "missing", "conflict", "unmet", "reference"],
  }).notNull(),
  field: text("field"),
});

/** The definition that wrote each stored field, so a release can tell what changed. */
export const storedFields = sqliteTable("data_fields", {
  collection: text("collection").notNull(),
  key: text("key").notNull(),
  definition: text("definition", { mode: "json" }).$type<Field>().notNull(),
});

export const migrations = [
  [
    `CREATE TABLE data_fields (
      collection TEXT NOT NULL, key TEXT NOT NULL, definition TEXT NOT NULL,
      PRIMARY KEY (collection, key)
    ) STRICT`,
    `CREATE TABLE data_refusals (
      commit_id TEXT NOT NULL, operation INTEGER NOT NULL, reason TEXT NOT NULL, field TEXT
    ) STRICT`,
  ],
] as const;

/** `startsAt` is stored as `starts_at`, because SQLite ignores case in names. */
export function snakeCase(name: string) {
  return name.replaceAll(/([a-z0-9])([A-Z])/gu, "$1_$2").toLowerCase();
}

export const systemColumns = {
  id: text("id").primaryKey(),
  version: text("version").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  createKey: text("create_key").unique(),
};
/** A reference to one record is stored in a column named after its field with this added. */
export const referenceSuffix = "_id";
const systemNames = ["id", "version", "created_at", "updated_at", "create_key"];

function columnBuilder(name: string, field: Field): SQLiteColumnBuilderBase {
  switch (field.type) {
    case "integer":
    case "money":
      return integer(name);
    case "number":
      return real(name);
    case "boolean":
      return integer(name, { mode: "boolean" });
    case "list":
    case "group":
    case "blocks":
    case "richText":
      return text(name, { mode: "json" });
    default:
      return text(name);
  }
}

function recordTable(name: string, columns: Readonly<Record<string, SQLiteColumnBuilderBase>>) {
  return sqliteTable(name, { ...columns, ...systemColumns });
}

/** A reference to many records is one row for each, so the database can protect both ends. */
function linkTable(name: string) {
  return sqliteTable(name, {
    record: text("record_id").notNull(),
    position: integer("position").notNull(),
    target: text("target_id").notNull(),
  });
}

/**
 * Reads a column with its default in place of a missing value. An index only helps a query with
 * the same expression, so the default is written out instead of bound.
 */
export function orDefault(column: SQLWrapper, fallback: Scalar | undefined) {
  return fallback === undefined
    ? sql`${column}`
    : sql`coalesce(${column}, ${fallback})`.inlineParams();
}

export interface FieldColumn {
  readonly field: Field;
  readonly key: string;
  readonly column: SQLiteColumn;
  /**
   * What a missing value means in a required field. A release that did not know the field yet
   * can save a record without it, until the next release fills it in.
   */
  readonly fallback: Scalar | undefined;
}

export interface FieldLinks {
  readonly field: Extract<Field, { type: "reference" }>;
  readonly key: string;
  readonly table: ReturnType<typeof linkTable>;
  readonly tableName: string;
}

export interface CollectionTable {
  readonly collection: string;
  readonly definition: DataCollection;
  readonly fields: Fields;
  readonly tableName: string;
  readonly table: ReturnType<typeof recordTable>;
  readonly columns: ReadonlyMap<string, FieldColumn>;
  readonly links: ReadonlyMap<string, FieldLinks>;
}

export function tableName(collection: string) {
  return "data_" + snakeCase(collection);
}

function collectionTable(collection: string, definition: DataCollection): CollectionTable {
  const { fields } = definition;
  const name = tableName(collection);
  const builders: Record<string, SQLiteColumnBuilderBase> = {};
  const links = new Map<string, FieldLinks>();
  const names = new Set(systemNames);
  for (const [fieldName, field] of Object.entries(fields)) {
    const key = snakeCase(storageKey(fieldName, field));
    if (field.type === "reference" && field.many) {
      const linkName = `${name}_${key}`;
      links.set(fieldName, { field, key, table: linkTable(linkName), tableName: linkName });
      continue;
    }
    const column = field.type === "reference" ? key + referenceSuffix : key;
    if (names.has(column))
      throw new Error(
        `${collection}.${fieldName} needs its own storage key. "${column}" is taken.`,
      );
    names.add(column);
    builders[fieldName] = columnBuilder(column, field);
  }
  const table = recordTable(name, builders);
  const stored: Readonly<Record<string, SQLiteColumn>> = getTableColumns(table);
  const columns = new Map<string, FieldColumn>();
  for (const [fieldName, field] of Object.entries(fields)) {
    const column = stored[fieldName];
    const fallback = field.required ? defaultOf(field) : undefined;
    if (column) columns.set(fieldName, { field, key: column.name, column, fallback });
  }
  return { collection, definition, fields, tableName: name, table, columns, links };
}

export type Tables = ReadonlyMap<string, CollectionTable>;

export function buildTables({ collections }: DataOptions): Tables {
  const tables = new Map<string, CollectionTable>();
  const names = new Set([tableName("fields"), tableName("refusals")]);
  for (const [collection, definition] of Object.entries(collections)) {
    const built = collectionTable(collection, definition);
    for (const name of [built.tableName, ...[...built.links.values()].map((l) => l.tableName)]) {
      if (names.has(name)) throw new Error(`Rename ${collection}. The table ${name} is taken.`);
      names.add(name);
    }
    tables.set(collection, built);
  }
  return tables;
}
