import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";

export const schemaTable = "collection_fields";

export class IncompatibleSchema extends Error {
  readonly _tag = "IncompatibleSchema";

  constructor(path: string, reason: string) {
    super(
      `${path} ${reason}. Restore the previous definition or run pakshi dev --fresh with separate data.`,
    );
  }
}

export interface StorageField {
  readonly name: string;
  readonly definition: string;
  readonly required: boolean;
  readonly column?: {
    readonly name: string;
    readonly type: "TEXT" | "INTEGER" | "REAL";
    readonly notNull: boolean;
  };
}

export interface CollectionTable {
  readonly name: string;
  readonly table: string;
  readonly fields: readonly StorageField[];
  readonly systemColumns: readonly string[];
  readonly constraint: string;
  readonly indexes: readonly string[];
  readonly checkLegacy: (columns: ReadonlySet<string>) => Promise<void>;
}

interface Column {
  name: string;
  type: string;
  notNull: number;
}

interface StoredField {
  name: string;
  definition: string;
  required: number;
}

export async function* legacyRows<Row>(db: D1Database, sql: string, ...params: string[]) {
  const pageSize = 100;
  const query = db.prepare(sql + " LIMIT ? OFFSET ?");
  for (let offset = 0; ; offset += pageSize) {
    const { results } = await query.bind(...params, pageSize, offset).all<Row>();
    yield* results;
    if (results.length < pageSize) return;
  }
}

export async function storedFields(db: D1Database, table: string) {
  const { results } = await db
    .prepare(`SELECT name, definition, required FROM ${schemaTable} WHERE source=?`)
    .bind(table)
    .all<StoredField>();
  return results;
}

export async function planCollections(db: D1Database, collections: readonly CollectionTable[]) {
  const metadata = await db
    .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?")
    .bind(schemaTable)
    .first();
  const statements: D1PreparedStatement[] = [];
  for (const {
    name,
    table,
    fields,
    systemColumns,
    constraint,
    indexes,
    checkLegacy,
  } of collections) {
    const columns = await db
      .prepare('SELECT name, type, "notnull" AS "notNull" FROM pragma_table_info(?)')
      .bind(table)
      .all<Column>();
    const physical = new Map(columns.results.map((column) => [column.name, column]));
    const existing = metadata ? await storedFields(db, table) : [];
    const previous = new Map(existing.map((field) => [field.name, field]));
    const legacy = physical.size > 0 && !previous.size;
    if (!physical.size && previous.size) throw new IncompatibleSchema(name, "is missing its table");

    for (const field of existing) {
      if (field.required && !fields.some((item) => item.name === field.name))
        throw new IncompatibleSchema(`${name}.${field.name}`, "is required and cannot be hidden");
    }

    const additions: StorageField[] = [];
    const definitions: string[] = [];
    for (const field of fields) {
      const path = `${name}.${field.name}`;
      const stored = previous.get(field.name);
      const { column } = field;
      const actual = column && physical.get(column.name);
      if (stored) {
        if (stored.definition !== field.definition || Boolean(stored.required) !== field.required)
          throw new IncompatibleSchema(path, "cannot change its stored type or constraints");
      } else {
        if (actual && !legacy)
          throw new IncompatibleSchema(path, "is missing its stored definition");
        if (physical.size && field.required && (!legacy || (column && !actual)))
          throw new IncompatibleSchema(path, "must be optional on an existing collection");
        additions.push(field);
      }
      if (!column) continue;
      if (actual) {
        if (actual.type !== column.type || Boolean(actual.notNull) !== column.notNull)
          throw new IncompatibleSchema(
            path,
            "does not match the stored column type or nullability",
          );
        continue;
      }
      if (stored) throw new IncompatibleSchema(path, "is missing its stored column");
      definitions.push(`${column.name} ${column.type}${column.notNull ? " NOT NULL" : ""}`);
    }

    if (legacy) {
      for (const column of physical.keys()) {
        const encoded = /^(?:field|f)_([0-9a-f]+)$/u.exec(column)?.[1];
        if (encoded && !fields.some((field) => field.column?.name === column)) {
          const key = new TextDecoder().decode(Uint8Array.fromHex(encoded));
          throw new IncompatibleSchema(
            `${name}.${key}`,
            "needs its original definition for the first upgrade",
          );
        }
      }
      await checkLegacy(new Set(physical.keys()));
    }
    const width = physical.size || systemColumns.length;
    if (width + definitions.length > 100)
      throw new IncompatibleSchema(
        name,
        "would exceed D1's 100-column limit including hidden fields",
      );

    if (!physical.size) {
      const parts = [...systemColumns, ...definitions, constraint];
      statements.push(db.prepare(`CREATE TABLE ${table} (${parts.join(", ")}) STRICT`));
    } else {
      for (const definition of definitions)
        statements.push(db.prepare(`ALTER TABLE ${table} ADD COLUMN ${definition}`));
    }
    for (const sql of indexes) statements.push(db.prepare(sql));
    if (additions.length) {
      statements.push(
        db
          .prepare(`INSERT INTO ${schemaTable} (source,name,definition,required)
        SELECT ?,json_extract(value,'$.name'),json_extract(value,'$.definition'),json_extract(value,'$.required')
        FROM json_each(?)`)
          .bind(table, JSON.stringify(additions)),
      );
    }
  }
  return statements;
}

type Prepare = () => Promise<D1PreparedStatement[]>;

export async function initializeCollections(db: D1Database, ...plans: Prepare[]) {
  const metadata = db.prepare(`CREATE TABLE IF NOT EXISTS ${schemaTable} (
    source TEXT NOT NULL, name TEXT NOT NULL, definition TEXT NOT NULL, required INTEGER NOT NULL,
    PRIMARY KEY (source,name)
  ) STRICT`);
  for (let attempt = 0; ; attempt++) {
    const statements = [metadata];
    for (const plan of plans) statements.push(...(await plan()));
    try {
      await db.batch(statements);
      return;
    } catch (error) {
      // A concurrent initializer can install the same table or field after inspection.
      if (
        attempt ||
        !(error instanceof Error) ||
        !/already exists|duplicate column name|UNIQUE constraint failed: collection_fields/u.test(
          error.message,
        )
      )
        throw error;
    }
  }
}
