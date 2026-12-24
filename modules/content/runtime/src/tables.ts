import {
  buildTables,
  createStoredFields,
  fieldOfKey,
  storedFieldsTable,
  type CollectionTable,
  type Layout,
  type Tables,
} from "@repo/collections";
import type { Collection, Revision } from "@repo/content-contract";
import { snakeCase, type Field, type Fields, type Problems, type Values } from "@repo/fields";
import { sql, type SQLWrapper } from "drizzle-orm";
import { integer, sqliteTable, text, type SQLiteColumnBuilderBase } from "drizzle-orm/sqlite-core";

import { storedForm } from "./values.js";

const json = (name: string) => text(name, { mode: "json" });

/**
 * Drafts and history hold JSON keyed by each field's storage key, so they also keep the
 * values of fields that the live release does not have.
 */
export const entries = sqliteTable("content_entries", {
  id: text("id").primaryKey(),
  collection: text("collection").notNull(),
  shared: json("shared").$type<Values>().notNull(),
  version: text("version").notNull(),
  updatedAt: integer("updated_at").notNull(),
  createKey: text("create_key"),
});

export const translations = sqliteTable("content_translations", {
  entry: text("entry_id").notNull(),
  locale: text("locale").notNull(),
  data: json("data").$type<Values>().notNull(),
});

export const revisions = sqliteTable("content_revisions", {
  id: text("id").primaryKey(),
  entry: text("entry_id").notNull(),
  locale: text("locale").notNull(),
  action: text("action").$type<Revision["action"]>().notNull(),
  actor: text("actor").notNull(),
  data: json("data").$type<Values>().notNull(),
  createdAt: integer("created_at").notNull(),
  /** Why the site cancelled a schedule by itself. */
  problems: json("problems").$type<Problems>(),
});

export const schedules = sqliteTable("content_schedules", {
  entry: text("entry_id").notNull(),
  locale: text("locale").notNull(),
  revision: text("revision_id").notNull(),
  dueAt: integer("due_at").notNull(),
  /** The storage keys that staff reviewed. A missing value among them is a removal. */
  reviewed: json("reviewed").$type<readonly string[]>().notNull(),
});

/** Only a digest of each token is stored, so a copy of the database opens no preview. */
export const previews = sqliteTable("content_previews", {
  digest: text("digest").primaryKey(),
  entry: text("entry_id").notNull(),
  locale: text("locale").notNull(),
  version: text("version").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

/** The images that live entries show. */
export const images = sqliteTable("content_images", {
  entry: text("entry_id").notNull(),
  locale: text("locale").notNull(),
  image: text("image_id").notNull(),
});

export const storedFields = storedFieldsTable("content_fields");

export const migrations = [
  [
    createStoredFields("content_fields"),
    `CREATE TABLE content_entries (
      id TEXT PRIMARY KEY, collection TEXT NOT NULL, shared TEXT NOT NULL,
      version TEXT NOT NULL UNIQUE, updated_at INTEGER NOT NULL, create_key TEXT,
      UNIQUE (collection, create_key)
    ) STRICT`,
    `CREATE INDEX content_entries_newest
      ON content_entries (collection, updated_at DESC, id DESC)`,
    `CREATE TABLE content_translations (
      entry_id TEXT NOT NULL REFERENCES content_entries (id), locale TEXT NOT NULL,
      data TEXT NOT NULL, PRIMARY KEY (entry_id, locale)
    ) STRICT`,
    `CREATE TABLE content_revisions (
      id TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES content_entries (id),
      locale TEXT NOT NULL, action TEXT NOT NULL, actor TEXT NOT NULL, data TEXT NOT NULL,
      created_at INTEGER NOT NULL, problems TEXT
    ) STRICT`,
    "CREATE INDEX content_history ON content_revisions (entry_id, locale, created_at DESC)",
    `CREATE TABLE content_schedules (
      entry_id TEXT NOT NULL REFERENCES content_entries (id), locale TEXT NOT NULL,
      revision_id TEXT NOT NULL REFERENCES content_revisions (id), due_at INTEGER NOT NULL,
      reviewed TEXT NOT NULL, PRIMARY KEY (entry_id, locale)
    ) STRICT`,
    `CREATE TABLE content_previews (
      digest TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES content_entries (id),
      locale TEXT NOT NULL, version TEXT NOT NULL, expires_at INTEGER NOT NULL
    ) STRICT`,
    `CREATE TABLE content_images (
      entry_id TEXT NOT NULL REFERENCES content_entries (id), locale TEXT NOT NULL,
      image_id TEXT NOT NULL, PRIMARY KEY (entry_id, locale, image_id)
    ) STRICT`,
    "CREATE INDEX content_images_by_image ON content_images (image_id)",
  ],
] as const;

/**
 * One published translation of an entry. A withdrawn one keeps its row without values, so it
 * still hides the default language. The underscores keep these apart from field names.
 */
const systemColumns = {
  _revision: text("_revision").primaryKey(),
  _entry: text("_entry").notNull(),
  _locale: text("_locale").notNull(),
  _withdrawn: integer("_withdrawn", { mode: "boolean" }).notNull(),
};

function liveTable(name: string, fields: Readonly<Record<string, SQLiteColumnBuilderBase>>) {
  return sqliteTable(name, { ...fields, ...systemColumns });
}
type LiveTable = ReturnType<typeof liveTable>;
/** Indexes cover only the rows this selects. SQLite cannot match them to a bound parameter. */
export const isLive = ({ _withdrawn }: { readonly _withdrawn: SQLWrapper }) =>
  sql`${_withdrawn} = 0`;
export type Live = CollectionTable<LiveTable>;
export type LiveTables = Tables<LiveTable>;

const prefix = "content_live_";
const tableName = (collection: string) => prefix + snakeCase(collection);

/** The parts of a group or a block are stored under permanent keys, so a table has those names. */
export function openTables(collections: Readonly<Record<string, Pick<Collection, "fields">>>) {
  const stored = Object.entries(collections).map(([name, { fields, ...definition }]) => [
    name,
    {
      ...definition,
      fields: Object.fromEntries(
        Object.entries(fields).map(([field, value]) => [field, storedForm(value)]),
      ),
    },
  ]);
  return buildTables(
    Object.fromEntries(stored),
    { tableName, table: liveTable, rowId: ({ _revision }) => _revision },
    [],
  );
}

/** Every field a collection has ever stored, by storage key, including any that are hidden. */
export function openStored(
  collection: string,
  stored: readonly { readonly key: string; readonly definition: Field }[],
): Live | undefined {
  const fields: Fields = Object.fromEntries(
    stored.map(({ key, definition }) => [fieldOfKey(key, definition), definition]),
  );
  return openTables({ [collection]: { fields } }).get(collection);
}

/**
 * With several languages, each rule gets a second index without the language in front. A list
 * that falls back to the default language reads two languages in one order. So does a unique rule
 * that covers all languages, because publishing looks for the value in every one of them.
 */
export const layoutFor = (locales: readonly string[]): Layout => ({
  prefix,
  storedFields,
  tableName,
  columns: [
    `"_revision" TEXT PRIMARY KEY REFERENCES content_revisions (id)`,
    `"_entry" TEXT NOT NULL REFERENCES content_entries (id)`,
    `"_locale" TEXT NOT NULL`,
    `"_withdrawn" INTEGER NOT NULL`,
  ],
  pointsAt: () => "content_entries",
  indexes: {
    translations: (name, table) =>
      sql`CREATE UNIQUE INDEX ${name} ON ${table} ("_entry", "_locale")`,
    live: (name, table) =>
      sql`CREATE INDEX ${name} ON ${table} ("_locale", "_entry") WHERE "_withdrawn" = 0`,
  },
  record: "_entry",
  scopes: (within) => (locales.length > 1 || !within.length ? [["_locale"], []] : [["_locale"]]),
  // The entry comes first, so that both of its languages are read together.
  tail: ["_entry", "_locale"],
  // Every live translation repeats a shared value, so a shared rule covers all languages.
  within: ({ fields }, { fields: names, unique }) =>
    unique && names.every((name) => !fields[name]?.localized) ? [] : ["_locale"],
  only: sql`"_withdrawn" = 0`,
  enforced: false,
  keepsNested: true,
});
