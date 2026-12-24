import { defaultOf, storageKey } from "@repo/fields";
import type { Field, Fields, Scalar, UniqueRule } from "@repo/fields/site";
import { sql, type SQLWrapper } from "drizzle-orm";
import {
  integer,
  real,
  sqliteTable,
  text,
  type SQLiteColumn,
  type SQLiteColumnBuilderBase,
  type SQLiteTable,
} from "drizzle-orm/sqlite-core";
import { getTableColumns } from "drizzle-orm/utils";

/** `startsAt` is stored as `starts_at`, because SQLite ignores case in names. */
export function snakeCase(name: string) {
  return name.replaceAll(/([a-z0-9])([A-Z])/gu, "$1_$2").toLowerCase();
}

/** The definition that wrote each stored field, so a release can tell what changed. */
export function storedFieldsTable(name: string) {
  return sqliteTable(name, {
    collection: text("collection").notNull(),
    key: text("key").notNull(),
    definition: text("definition", { mode: "json" }).$type<Field>().notNull(),
  });
}
export type StoredFields = ReturnType<typeof storedFieldsTable>;

export const createStoredFields = (name: string) => `CREATE TABLE ${name} (
      collection TEXT NOT NULL, key TEXT NOT NULL, definition TEXT NOT NULL,
      PRIMARY KEY (collection, key)
    ) STRICT`;

/** A reference to one record is stored in a column named after its field with this added. */
const referenceSuffix = "_id";

/** The name of the field behind a stored column, which `key` on a renamed field must match. */
export function fieldOfKey(key: string, field: Field) {
  return field.type === "reference" && !field.many ? key.slice(0, -referenceSuffix.length) : key;
}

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

export interface PlainColumn {
  readonly column: SQLiteColumn;
  readonly field: Field;
  /**
   * What a missing value means in a required field. A release that did not know the field yet
   * can save a record without it, until the next release fills it in.
   */
  readonly fallback?: Scalar | undefined;
}

export interface FieldColumn extends PlainColumn {
  readonly key: string;
  readonly fallback: Scalar | undefined;
}

export interface FieldLinks {
  readonly field: Extract<Field, { type: "reference" }>;
  readonly key: string;
  readonly table: ReturnType<typeof linkTable>;
  readonly tableName: string;
}

interface Definition {
  readonly fields: Fields;
  readonly indexes?: readonly (readonly string[])[];
  readonly unique?: readonly UniqueRule[];
}

/** How one collection is stored. */
export interface CollectionTable<Table extends SQLiteTable = SQLiteTable> {
  readonly collection: string;
  readonly definition: Definition;
  readonly fields: Fields;
  readonly tableName: string;
  readonly table: Table;
  /** Identifies a row. Links refer to it. */
  readonly rowId: SQLiteColumn;
  readonly columns: ReadonlyMap<string, FieldColumn>;
  readonly links: ReadonlyMap<string, FieldLinks>;
}

export type Tables<Table extends SQLiteTable = SQLiteTable> = ReadonlyMap<
  string,
  CollectionTable<Table>
>;

type Columns = Readonly<Record<string, SQLiteColumnBuilderBase>>;

interface Store<Table extends SQLiteTable> {
  readonly tableName: (collection: string) => string;
  /** Adds the columns that every row has besides its fields. */
  readonly table: (name: string, fields: Columns) => Table;
  readonly rowId: (table: Table) => SQLiteColumn;
}

function collectionTable<Table extends SQLiteTable>(
  collection: string,
  definition: Definition,
  store: Store<Table>,
): CollectionTable<Table> {
  const { fields } = definition;
  const name = store.tableName(collection);
  const builders: Record<string, SQLiteColumnBuilderBase> = {};
  const links = new Map<string, FieldLinks>();
  const names = new Set(
    Object.values<SQLiteColumn>(getTableColumns(store.table(name, {}))).map(
      (column) => column.name,
    ),
  );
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
  const table = store.table(name, builders);
  const stored: Readonly<Record<string, SQLiteColumn>> = getTableColumns(table);
  const columns = new Map<string, FieldColumn>();
  for (const [fieldName, field] of Object.entries(fields)) {
    const column = stored[fieldName];
    const fallback = field.required ? defaultOf(field) : undefined;
    if (column && builders[fieldName])
      columns.set(fieldName, { field, key: column.name, column, fallback });
  }
  return {
    collection,
    definition,
    fields,
    tableName: name,
    table,
    rowId: store.rowId(table),
    columns,
    links,
  };
}

/** Builds the tables of every collection. `reserved` names belong to the module itself. */
export function buildTables<Table extends SQLiteTable>(
  collections: Readonly<Record<string, Definition>>,
  store: Store<Table>,
  reserved: readonly string[],
): Tables<Table> {
  const tables = new Map<string, CollectionTable<Table>>();
  const names = new Set(reserved);
  for (const [collection, definition] of Object.entries(collections)) {
    const built = collectionTable(collection, definition, store);
    for (const name of [built.tableName, ...[...built.links.values()].map((l) => l.tableName)]) {
      if (names.has(name)) throw new Error(`Rename ${collection}. The table ${name} is taken.`);
      names.add(name);
    }
    tables.set(collection, built);
  }
  return tables;
}
