import type { MediaVariant } from "@repo/media-contract";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const assets = sqliteTable("media_assets", {
  id: text("id").primaryKey(),
  /** `staging` until every file is stored, and `discarding` once its files may be deleted. */
  status: text("status", { enum: ["staging", "ready", "discarding"] }).notNull(),
  name: text("name").notNull(),
  type: text("type").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  bytes: integer("bytes").notNull(),
  variants: text("variants", { mode: "json" }).$type<readonly MediaVariant[]>().notNull(),
  smallBytes: integer("small_bytes").notNull(),
  createdAt: integer("created_at").notNull(),
  folder: text("folder").notNull(),
  alt: text("alt").notNull(),
  archived: integer("archived", { mode: "boolean" }).notNull(),
  version: text("version").notNull(),
});

export const migrations = [
  [
    `CREATE TABLE media_assets (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL CHECK (status IN ('staging', 'ready', 'discarding')),
      name TEXT NOT NULL, type TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL,
      bytes INTEGER NOT NULL, variants TEXT NOT NULL, small_bytes INTEGER NOT NULL,
      created_at INTEGER NOT NULL, folder TEXT NOT NULL, alt TEXT NOT NULL,
      archived INTEGER NOT NULL CHECK (archived IN (0, 1)), version TEXT NOT NULL
    ) STRICT`,
    `CREATE INDEX media_newest
      ON media_assets (status, archived, created_at DESC, id DESC)`,
    `CREATE INDEX media_by_folder
      ON media_assets (status, folder, archived, created_at DESC, id DESC)`,
    "CREATE INDEX media_unfinished ON media_assets (created_at) WHERE status <> 'ready'",
  ],
] as const;
