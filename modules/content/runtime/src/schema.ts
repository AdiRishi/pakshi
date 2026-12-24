import type { D1Database } from "@cloudflare/workers-types";
import { mediaReferenceSchema } from "@pakshi/media-runtime/references";
import {
  isScalar,
  validateValues,
  Values,
  type Collection,
  type ContentConfig,
  Field,
  type Fields,
} from "@repo/content-contract";
import { storageKey } from "@repo/fields";
import {
  IncompatibleSchema,
  legacyRows,
  planCollections,
  schemaTable,
  storedFields,
  type CollectionTable,
  type StorageField,
} from "@repo/schema-plan";
import * as Schema from "effect/Schema";

import { missingReferences, requireField } from "./values.js";

export const decodeValues = Schema.decodeUnknownSync(Schema.fromJsonString(Values));

const decodeField = Schema.decodeUnknownSync(Schema.fromJsonString(Field));
const decodeNames = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.String)));

export function reviewedFields(fields: Fields, reviewed: string | null) {
  if (reviewed === null) return fields;
  const names = new Set(decodeNames(reviewed));
  return Object.fromEntries(Object.entries(fields).filter(([key]) => names.has(key)));
}

export function collectionByKey({ fields, indexes = [] }: Collection): Collection {
  return {
    publishing: true,
    fields: Object.fromEntries(
      Object.entries(fields).map(([name, field]) => [storageKey(name, field), field]),
    ),
    indexes: indexes.map((index) =>
      index.map((name) => storageKey(name, requireField(fields, name))),
    ),
  };
}

export async function storedCollection(
  db: D1Database,
  name: string,
  reviewed: string | null = null,
): Promise<Collection> {
  const stored = await storedFields(db, table(name));
  const fields = Object.fromEntries(
    stored.map(({ name, definition }) => [name, decodeField(definition)]),
  );
  return { publishing: true, fields: reviewedFields(fields, reviewed) };
}

function columnType(field: Field) {
  switch (field.type) {
    case "number":
    case "boolean":
      return "REAL";
    case "integer":
    case "money":
      return "INTEGER";
    default:
      return "TEXT";
  }
}

// SQLite identifiers are case insensitive, even when quoted.
const livePrefix = "content_live_";

export function table(collection: string) {
  return livePrefix + new TextEncoder().encode(collection).toHex();
}

export function column(field: string) {
  return "f_" + new TextEncoder().encode(field).toHex();
}

export function scalarFields({ fields }: Collection) {
  return Object.entries(fields).filter(([, field]) => isScalar(field));
}

function storageFields(fields: Fields): Fields {
  return Object.fromEntries(
    Object.entries(fields)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([name, field]) => [name, storageField(field)]),
  );
}

function storageField(field: Field): Field {
  const options = {
    required: Boolean(field.required),
    localized: Boolean(field.localized),
    unique: Boolean(field.unique),
  };
  switch (field.type) {
    case "reference":
      return {
        ...options,
        type: field.type,
        collection: field.collection,
        many: Boolean(field.many),
      };
    case "group":
      return { ...options, type: field.type, fields: storageFields(field.fields) };
    case "blocks":
      return {
        ...options,
        type: field.type,
        blocks: Object.fromEntries(
          Object.entries(field.blocks)
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([name, fields]) => [name, storageFields(fields)]),
        ),
      };
    default:
      return { ...options, type: field.type };
    case "money":
      return { ...options, type: field.type, currency: field.currency };
    // A release can add a choice, so stored choices are kept as text.
    case "select":
      return { ...options, type: "text" };
    case "list":
      return {
        ...options,
        type: field.type,
        of: { type: field.of.type === "select" ? "text" : field.of.type },
      };
  }
}

async function checkLegacy(
  db: D1Database,
  name: string,
  collection: Collection,
  columns: ReadonlySet<string>,
) {
  const source = table(name);
  const { results: triggers } = await db
    .prepare("SELECT name FROM sqlite_schema WHERE type='trigger' AND tbl_name=?")
    .bind(source)
    .all<{ name: string }>();
  for (const [key, field] of scalarFields(collection)) {
    if (!columns.has(column(key))) continue;
    const unique = triggers.some((trigger) => trigger.name === `${source}_check_${column(key)}`);
    if (unique !== Boolean(field.unique))
      throw new IncompatibleSchema(`content.${name}.${key}`, "cannot change its uniqueness rule");
    if (unique) {
      const { results } = await db
        .prepare("SELECT name FROM pragma_index_info(?) ORDER BY seqno")
        .bind(`${source}_unique_${column(key)}`)
        .all<{ name: string }>();
      const expected = field.localized ? ["locale", column(key)] : [column(key)];
      if (results.map((row) => row.name).join() !== expected.join())
        throw new IncompatibleSchema(
          `content.${name}.${key}`,
          "cannot change the scope of uniqueness",
        );
    }
  }
  const snapshots = legacyRows<{ kind: string; data: string }>(
    db,
    `SELECT 'shared' AS kind, shared AS data FROM content_entries WHERE collection=?1
    UNION ALL SELECT 'translation', t.data FROM content_translations t
      JOIN content_entries e ON e.id=t.id WHERE e.collection=?1
    UNION ALL SELECT r.action, r.data FROM content_revisions r
      JOIN content_entries e ON e.id=r.id WHERE e.collection=?1
    UNION ALL SELECT 'publish', data FROM ${source} WHERE withdrawn=0`,
    name,
  );
  for await (const row of snapshots) {
    const values = decodeValues(row.data);
    const errors = validateValues(
      collection.fields,
      values,
      row.kind === "publish" || row.kind === "schedule",
    );
    const invalid =
      Object.keys(errors)[0] ?? Object.keys(await missingReferences(db, collection, values))[0];
    if (invalid)
      throw new IncompatibleSchema(`content.${name}.${invalid}`, "has incompatible stored content");
    if (row.kind === "shared" || row.kind === "translation") {
      for (const key of Object.keys(values)) {
        if (Boolean(collection.fields[key]?.localized) !== (row.kind === "translation"))
          throw new IncompatibleSchema(
            `content.${name}.${key}`,
            "cannot change how translations are stored",
          );
      }
    }
  }
}

function projection(db: D1Database, name: string, collection: Collection): CollectionTable {
  const source = table(name);
  const ddl: string[] = [];
  for (const [key, field] of scalarFields(collection)) {
    if (!field.unique) continue;
    const col = column(key);
    const locale = field.localized ? "locale = NEW.locale AND " : "";
    // All live translations of an entry share non-localized values, so a
    // uniqueness check on those fields must allow the entry's other locales.
    ddl.push(
      `CREATE INDEX IF NOT EXISTS ${source}_unique_${col}
        ON ${source} (${field.localized ? "locale, " : ""}${col}) WHERE withdrawn = 0`,
      `CREATE TRIGGER IF NOT EXISTS ${source}_check_${col}
        BEFORE INSERT ON ${source} WHEN NEW.withdrawn = 0 AND NEW.${col} IS NOT NULL
        AND EXISTS (SELECT 1 FROM ${source}
          WHERE withdrawn = 0 AND ${locale}${col} = NEW.${col} AND id <> NEW.id)
        BEGIN SELECT RAISE(ABORT,'content_unique_${col}'); END`,
    );
  }
  for (const keys of collection.indexes ?? []) {
    const cols = keys.map(column);
    ddl.push(`CREATE INDEX IF NOT EXISTS ${source}_idx_${cols.join("_")}
      ON ${source} (locale, ${cols.join(", ")}, id) WHERE withdrawn = 0`);
  }
  return {
    name: `content.${name}`,
    table: source,
    fields: Object.entries(collection.fields).map(([name, field]): StorageField => {
      const base = {
        name,
        definition: JSON.stringify(storageField(field)),
        required: Boolean(field.required),
      };
      if (!isScalar(field)) return base;
      return { ...base, column: { name: column(name), type: columnType(field), notNull: false } };
    }),
    checkLegacy: (columns) => checkLegacy(db, name, collection, columns),
    systemColumns: [
      "id TEXT NOT NULL REFERENCES content_entries(id)",
      "locale TEXT NOT NULL",
      "revision TEXT NOT NULL REFERENCES content_revisions(revision)",
      "data TEXT NOT NULL",
      "withdrawn INTEGER NOT NULL",
    ],
    constraint: "PRIMARY KEY (id,locale)",
    indexes: ddl,
  };
}

export async function planSchema(db: D1Database, config: ContentConfig) {
  const statements = [
    `CREATE TABLE IF NOT EXISTS content_environment (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT NOT NULL
    ) STRICT`,
    "INSERT OR IGNORE INTO content_environment VALUES (1, lower(hex(randomblob(16))))",
    `CREATE TABLE IF NOT EXISTS content_entries (
      id TEXT PRIMARY KEY, collection TEXT NOT NULL, shared TEXT NOT NULL,
      version TEXT NOT NULL UNIQUE, updated_at INTEGER NOT NULL
    ) STRICT`,
    "CREATE INDEX IF NOT EXISTS content_changes ON content_entries(collection,updated_at DESC,id DESC)",
    `CREATE TABLE IF NOT EXISTS content_translations (
      id TEXT NOT NULL REFERENCES content_entries(id), locale TEXT NOT NULL,
      data TEXT NOT NULL, PRIMARY KEY (id,locale)
    ) STRICT`,
    `CREATE TABLE IF NOT EXISTS content_revisions (
      revision TEXT PRIMARY KEY, id TEXT NOT NULL REFERENCES content_entries(id), locale TEXT NOT NULL,
      action TEXT NOT NULL, actor TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL
    ) STRICT`,
    "CREATE INDEX IF NOT EXISTS content_history ON content_revisions(id,locale,created_at DESC)",
    `CREATE TABLE IF NOT EXISTS content_schedule (
      id TEXT NOT NULL REFERENCES content_entries(id), locale TEXT NOT NULL,
      revision TEXT NOT NULL REFERENCES content_revisions(revision),
      due INTEGER NOT NULL, reviewed TEXT, PRIMARY KEY (id,locale)
    ) STRICT`,
    "CREATE INDEX IF NOT EXISTS content_due ON content_schedule(due)",
    `CREATE TABLE IF NOT EXISTS content_links (
      collection TEXT NOT NULL, id TEXT NOT NULL REFERENCES content_entries(id),
      locale TEXT NOT NULL, field TEXT NOT NULL, position INTEGER NOT NULL,
      target TEXT NOT NULL REFERENCES content_entries(id),
      PRIMARY KEY (collection,id,locale,field,position)
    ) STRICT`,
    `CREATE TABLE IF NOT EXISTS content_preview_release (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), release TEXT NOT NULL
    ) STRICT`,
    "INSERT OR IGNORE INTO content_preview_release VALUES (1, '')",
    `CREATE TABLE IF NOT EXISTS content_previews (
      digest TEXT PRIMARY KEY, id TEXT NOT NULL REFERENCES content_entries(id),
      locale TEXT NOT NULL, version TEXT NOT NULL, expires_at INTEGER NOT NULL
    ) STRICT`,
    "CREATE INDEX IF NOT EXISTS content_expiry ON content_previews(expires_at)",
  ];
  const legacySchedule = await db
    .prepare(
      "SELECT count(*) FROM pragma_table_info('content_schedule') HAVING sum(name='reviewed')=0",
    )
    .first();
  if (legacySchedule) {
    // Earlier snapshots include inherited live values. Shared values came from
    // the last save in any language if reviewed, or from live content if hidden.
    // A missing value that was live at scheduling time is an approved removal.
    statements.push(
      "ALTER TABLE content_schedule ADD COLUMN reviewed TEXT",
      `UPDATE content_schedule SET reviewed=(
        SELECT json_group_array(DISTINCT field.key)
        FROM content_revisions scheduled
        JOIN content_entries e ON e.id=scheduled.id
        JOIN content_revisions r ON r.rowid=scheduled.rowid OR (
          r.action='publish' AND r.rowid IN (
            SELECT max(rowid) FROM content_revisions
            WHERE id=scheduled.id AND rowid<scheduled.rowid AND action IN ('publish','withdraw')
            GROUP BY locale
          )
        )
        JOIN json_each(r.data) field
        LEFT JOIN json_each(scheduled.data) snapshot ON snapshot.key=field.key
        LEFT JOIN ${schemaTable} f ON f.source='${livePrefix}' || lower(hex(e.collection)) AND f.name=field.key
        WHERE scheduled.revision=content_schedule.revision AND (
          snapshot.key IS NULL OR f.name IS NULL OR json_extract(f.definition,'$.localized') OR
          EXISTS (
            SELECT 1 FROM json_each((
              SELECT data FROM content_revisions
              WHERE id=e.id AND action IN ('save','restore') AND rowid<scheduled.rowid
              ORDER BY rowid DESC LIMIT 1
            )) draft
            WHERE draft.key=field.key AND draft.type=snapshot.type AND draft.value IS snapshot.value
          )
        )
      )`,
    );
  }
  const projections = await planCollections(
    db,
    Object.entries(config.collections).map(([name, collection]) =>
      projection(db, name, collectionByKey(collection)),
    ),
  );
  return [
    ...statements.map((statement) => db.prepare(statement)),
    ...mediaReferenceSchema(db),
    ...projections,
  ];
}

export async function digest(text: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return new Uint8Array(hash).toHex();
}
