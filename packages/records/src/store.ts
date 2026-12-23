import type { D1Database } from "@cloudflare/workers-types";
import { storageKey } from "@repo/fields";
import {
  IncompatibleSchema,
  initializeCollections,
  legacyRows,
  planCollections,
  type CollectionTable,
} from "@repo/schema-plan";
import { DateTime, Option, Predicate, Schema } from "effect";

import { validateRecords } from "./config.js";
import { pageQuery } from "./query.js";
import { recordTokens, type RecordEnvironment } from "./tokens.js";
import type {
  Changes,
  Collection,
  DataConfig,
  PrivateRecord,
  RecordPage,
  RecordQuery,
  Values,
  WriteResult,
} from "./types.js";

const text = Schema.String.check(Schema.isPattern(/\S/u));
const isText = Schema.is(text);
const isId = Schema.is(Schema.String.check(Schema.isUUID(4)));
const date = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u),
  Schema.makeFilter((value) => {
    const parsed = DateTime.make(value);
    return Option.isSome(parsed) && DateTime.formatIsoDateUtc(parsed.value) === value;
  }),
);
const dates = Schema.Array(date).check(Schema.isNonEmpty(), Schema.isUnique());
const storedDates = Schema.fromJsonString(dates);
const decodeDates = Schema.decodeUnknownSync(storedDates);
const schemas = { text, integer: Schema.Int, date, dates };

interface Row {
  id: string;
  version: string;
  owner: string;
  created_at: number;
  [column: string]: string | number | null;
}

// SQLite identifiers are case insensitive even when quoted.
export function recordTable(name: string) {
  return "records_" + new TextEncoder().encode(name).toHex();
}

function column(name: string) {
  return "field_" + new TextEncoder().encode(name).toHex();
}

function fields(definition: Collection["fields"], managed: boolean) {
  return Object.entries(definition).map(([name, field]) => {
    const {
      type,
      optional = false,
      editable = false,
    } = Predicate.isString(field) ? { type: field } : field;
    const key = storageKey(name, field);
    return {
      name,
      key,
      column: column(key),
      type,
      managed,
      editable,
      required: !managed && !optional,
    };
  });
}

function patch(writable: ReturnType<typeof fields>) {
  if (!writable.length) return Schema.Never;
  return Schema.Struct(
    Object.fromEntries(
      writable.map(({ name, type, required }) => [
        name,
        Schema.optionalKey(required ? schemas[type] : Schema.NullOr(schemas[type])),
      ]),
    ),
  ).check(Schema.isMinProperties(1));
}

function collection(
  db: D1Database,
  name: string,
  definition: Collection,
  tokens: ReturnType<typeof recordTokens>,
) {
  const table = recordTable(name);
  const visitor = fields(definition.fields, false);
  const staff = fields(definition.managed ?? {}, true);
  const all = [...visitor, ...staff];
  const create = Schema.Struct(
    Object.fromEntries(
      visitor.map(({ name, type, required }) => [
        name,
        required ? schemas[type] : Schema.optionalKey(schemas[type]),
      ]),
    ),
  );

  async function record(row: Row): Promise<PrivateRecord> {
    const values = new Map<string, Values[string]>();
    for (const field of all) {
      const value = row[field.column];
      if (value != null)
        values.set(field.name, field.type === "dates" ? decodeDates(value) : value);
    }
    return {
      id: row.id,
      owner: row.owner,
      version: await tokens.sign(["version", name, row.id], row.version),
      createdAt: row.created_at,
      values: Object.fromEntries(values),
    };
  }

  async function checkLegacy(columns: ReadonlySet<string>) {
    for (const field of visitor) {
      if (!field.required && columns.has(field.column))
        throw new IncompatibleSchema(`data.${name}.${field.name}`, "was a staff field");
    }
    const validators = all.map(({ name, column, type }) => ({
      name,
      column,
      decode: Schema.decodeUnknownOption(type === "dates" ? storedDates : schemas[type]),
    }));
    for await (const row of legacyRows<Row>(db, `SELECT * FROM ${table} ORDER BY id`)) {
      for (const field of validators) {
        const value = row[field.column];
        if (value != null && Option.isNone(field.decode(value))) {
          throw new IncompatibleSchema(
            `data.${name}.${field.name}`,
            "has incompatible stored values",
          );
        }
      }
    }
  }

  return {
    table,
    record,
    encode(values: Partial<Changes>) {
      return all.flatMap(({ name, column }) => {
        if (!Object.hasOwn(values, name)) return [];
        const value = values[name];
        return [{ column, value: Array.isArray(value) ? JSON.stringify(value) : value }];
      });
    },
    columns: new Map(
      all.map((field) => [field.name, { ...field, valid: Schema.is(schemas[field.type]) }]),
    ),
    createDefaults: Object.fromEntries(
      visitor.filter((field) => !field.required).map(({ name }) => [name, null] as const),
    ),
    decodeCreate: Schema.decodeUnknownOption(create, { onExcessProperty: "error" }),
    decodeStaff: Schema.decodeUnknownOption(patch(staff), { onExcessProperty: "error" }),
    decodeOwner: Schema.decodeUnknownOption(patch(visitor.filter((field) => field.editable)), {
      onExcessProperty: "error",
    }),
    schema: {
      name: `data.${name}`,
      table,
      fields: all.map(({ key, type, column, managed, required }) => ({
        name: key,
        definition: managed || required ? type : `visitor:${type}`,
        required,
        column: { name: column, type: type === "integer" ? "INTEGER" : "TEXT", notNull: required },
      })),
      checkLegacy,
      systemColumns: [
        "id TEXT PRIMARY KEY",
        "owner TEXT NOT NULL",
        "idempotency_key TEXT NOT NULL",
        "version TEXT NOT NULL",
        "created_at INTEGER NOT NULL",
      ],
      constraint: "UNIQUE (owner, idempotency_key)",
      indexes: [
        `CREATE INDEX IF NOT EXISTS ${table}_recent ON ${table}(created_at DESC, id DESC)`,
        `CREATE INDEX IF NOT EXISTS ${table}_owner ON ${table}(owner, created_at DESC, id DESC)`,
      ],
    } satisfies CollectionTable,
  };
}

export function makeRecords(db: D1Database, config: DataConfig, environment: RecordEnvironment) {
  const tokens = recordTokens(environment);
  const collections = new Map(
    Object.entries(config.collections).map(([name, definition]) => [
      name,
      collection(db, name, definition, tokens),
    ]),
  );

  function plan() {
    validateRecords(config);
    return planCollections(
      db,
      [...collections.values()].map(({ schema }) => schema),
    );
  }

  async function create(
    owner: string,
    name: string,
    key: string,
    values: Values,
    mode: "create" | "retryOnly" | "ifAbsent" = "create",
  ): Promise<WriteResult> {
    if (!isText(owner)) return { status: "forbidden" };
    const target = collections.get(name);
    if (!target) return { status: "missing" };
    const input = target.decodeCreate(values);
    if (!isText(key) || Option.isNone(input)) return { status: "invalid" };
    const entries = target.encode({ ...target.createDefaults, ...input.value });
    if (mode !== "retryOnly") {
      const columns = [
        "id",
        "owner",
        "idempotency_key",
        "version",
        "created_at",
        ...entries.map((entry) => entry.column),
      ];
      const row = await db
        .prepare(`INSERT INTO ${target.table} (${columns.join(", ")})
        VALUES (${columns.map(() => "?").join(", ")})
        ON CONFLICT (owner, idempotency_key) DO NOTHING RETURNING *`)
        .bind(
          crypto.randomUUID(),
          owner,
          key,
          crypto.randomUUID(),
          Date.now(),
          ...entries.map((entry) => entry.value),
        )
        .first<Row>();
      if (row) return { status: "saved", record: await target.record(row) };
    }
    const existing = await db
      .prepare(`SELECT * FROM ${target.table} WHERE owner = ? AND idempotency_key = ?`)
      .bind(owner, key)
      .first<Row>();
    if (!existing) return { status: "invalid" };
    if (mode !== "ifAbsent" && entries.some((entry) => existing[entry.column] !== entry.value)) {
      return { status: "conflict" };
    }
    return { status: "saved", record: await target.record(existing) };
  }

  async function list(
    name: string,
    owner: string | null,
    input: RecordQuery | string = {},
  ): Promise<RecordPage | null> {
    const target = collections.get(name);
    if (!target || (owner !== null && !isText(owner))) return null;
    const query = await pageQuery(target.columns, tokens, name, owner, input);
    if (!query) return null;
    const { results } = await db
      .prepare(`SELECT * FROM ${target.table} ${query.sql}`)
      .bind(...query.params)
      .all<Row>();
    const items = await Promise.all(results.slice(0, query.limit).map(target.record));
    const last = results[query.limit - 1];
    const nextCursor = last && results.length > query.limit ? await query.next(last) : null;
    return { items, nextCursor };
  }

  async function get(
    name: string,
    id: string,
    owner: string | null = null,
  ): Promise<PrivateRecord | null> {
    const target = collections.get(name);
    if (!target || !isId(id) || (owner !== null && !isText(owner))) return null;
    const row = await db
      .prepare(
        `SELECT * FROM ${target.table} WHERE id = ?${owner === null ? "" : " AND owner = ?"}`,
      )
      .bind(id, ...(owner === null ? [] : [owner]))
      .first<Row>();
    return row && target.record(row);
  }

  async function update(
    name: string,
    id: string,
    version: string,
    changes: Changes,
    owner: string | null = null,
  ): Promise<WriteResult> {
    if (owner !== null && !isText(owner)) return { status: "forbidden" };
    const target = collections.get(name);
    if (!target || !isId(id)) return { status: "missing" };
    const input = owner === null ? target.decodeStaff(changes) : target.decodeOwner(changes);
    if (!isText(version) || Option.isNone(input)) return { status: "invalid" };
    const expected = await tokens.read(["version", name, id], version);
    const entries = target.encode(input.value);
    const assignments = entries.map((entry) => entry.column + " = ?");
    const saved = await db
      .prepare(`UPDATE ${target.table} SET version = ?, ${assignments.join(", ")}
        WHERE id = ? AND version = ?${owner === null ? "" : " AND owner = ?"} RETURNING *`)
      .bind(
        crypto.randomUUID(),
        ...entries.map((entry) => entry.value),
        id,
        expected,
        ...(owner === null ? [] : [owner]),
      )
      .first<Row>();
    if (saved) return { status: "saved", record: await target.record(saved) };
    return { status: (await get(name, id, owner)) ? "conflict" : "missing" };
  }

  return { plan, initialize: () => initializeCollections(db, plan), create, list, get, update };
}
