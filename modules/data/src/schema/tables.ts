import type { Migrations } from "@repo/runtime";

/** Pakshi's own tables of this module. `prepare` makes those of a site's collections. */
export const dataMigrations: Migrations = [
  [
    /* Where each value of a collection is kept, and when a release last asked for it. */
    `CREATE TABLE pakshi_columns (
      table_name TEXT NOT NULL, key TEXT NOT NULL,
      place TEXT NOT NULL CHECK (place IN ('column', 'more')), wanted_at INTEGER NOT NULL,
      PRIMARY KEY (table_name, key)) STRICT`,

    /* What staff work on. The draft holds the values that all languages share, and those of each. */
    `CREATE TABLE pakshi_entries (
      collection TEXT NOT NULL, id TEXT NOT NULL,
      draft TEXT NOT NULL, revision TEXT NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT,
      publish_at INTEGER, publish_languages TEXT, publish_problem TEXT, deleted_at INTEGER,
      PRIMARY KEY (collection, id)) STRICT`,
    `CREATE INDEX pakshi_entries_deleted ON pakshi_entries (deleted_at)
      WHERE deleted_at IS NOT NULL`,
    /* The draft as it was each time that it was published. */
    `CREATE TABLE pakshi_versions (
      id TEXT PRIMARY KEY, collection TEXT NOT NULL, entry TEXT NOT NULL, number INTEGER NOT NULL,
      draft TEXT NOT NULL, languages TEXT NOT NULL,
      published_at INTEGER NOT NULL, published_by TEXT,
      UNIQUE (collection, entry, number)) STRICT`,
    /* Every address that an entry ever had. The newest one is its address now. The language is
       empty for a slug that all languages share. */
    `CREATE TABLE pakshi_addresses (
      collection TEXT NOT NULL, field TEXT NOT NULL, language TEXT NOT NULL, slug TEXT NOT NULL,
      entry TEXT NOT NULL, since INTEGER NOT NULL,
      PRIMARY KEY (collection, field, language, slug)) STRICT`,
    `CREATE INDEX pakshi_addresses_entry ON pakshi_addresses (collection, entry)`,

    /* These two are only used inside a batch, and are empty after it. The first says what the batch
       has changed, and the second how much room the same records took before. */
    `CREATE TABLE pakshi_touched (
      collection TEXT NOT NULL, id TEXT NOT NULL,
      change TEXT NOT NULL CHECK (change IN ('saved', 'deleted')),
      fields TEXT NOT NULL DEFAULT '[]') STRICT`,
    `CREATE TABLE pakshi_places_before (
      rule TEXT NOT NULL, id TEXT NOT NULL, place TEXT NOT NULL,
      starts ANY, ends ANY, amount REAL NOT NULL, PRIMARY KEY (rule, id)) STRICT`,
  ],
];
