import type { D1Database } from "@cloudflare/workers-types";
import { isScalar, Values, type Collection, type ContentConfig } from "@repo/content-contract";
import { contentMediaTable } from "@repo/media-contract";
import * as Schema from "effect/Schema";

export const decodeValues = Schema.decodeUnknownSync(Schema.fromJsonString(Values));

// SQLite identifiers are case insensitive, even when quoted.
export function table(collection: string) {
  return "content_live_" + new TextEncoder().encode(collection).toHex();
}

export function column(field: string) {
  return "f_" + new TextEncoder().encode(field).toHex();
}

export function scalarFields({ fields }: Collection) {
  return Object.entries(fields).filter(([, field]) => isScalar(field));
}

function projection(name: string, collection: Collection) {
  const source = table(name);
  const fields = scalarFields(collection);
  const columns = fields.map(([key, field]) => {
    const type = field.type === "number" || field.type === "boolean" ? "REAL" : "TEXT";
    return `${column(key)} ${type}`;
  });
  const ddl = [
    `CREATE TABLE IF NOT EXISTS ${source} (
     id TEXT NOT NULL REFERENCES content_entries(id),
     locale TEXT NOT NULL,
     revision TEXT NOT NULL REFERENCES content_revisions(revision),
     data TEXT NOT NULL,
     withdrawn INTEGER NOT NULL,
     ${columns.length ? columns.join(", ") + "," : ""}
     PRIMARY KEY (id,locale)
   ) STRICT`,
  ];
  for (const [key, field] of fields) {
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
  return ddl;
}

export async function initialize(db: D1Database, config: ContentConfig) {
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
      due INTEGER NOT NULL, PRIMARY KEY (id,locale)
    ) STRICT`,
    "CREATE INDEX IF NOT EXISTS content_due ON content_schedule(due)",
    contentMediaTable,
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
    ...Object.entries(config.collections).flatMap(([name, collection]) =>
      projection(name, collection),
    ),
  ];
  await db.batch(statements.map((statement) => db.prepare(statement)));
}

export async function digest(text: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return new Uint8Array(hash).toHex();
}
