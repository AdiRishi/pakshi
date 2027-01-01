import type { Migrations } from "@repo/module/runtime";

export const migrations: Migrations = [
  [
    // Private addresses name the file ID. Public addresses name one revision.
    `CREATE TABLE files (
      id TEXT PRIMARY KEY, public_id TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL, type TEXT NOT NULL, bytes INTEGER NOT NULL CHECK (bytes > 0),
      width INTEGER NOT NULL, height INTEGER NOT NULL, unused_since INTEGER,
      object TEXT NOT NULL UNIQUE, added_at INTEGER NOT NULL,
      in_library INTEGER NOT NULL DEFAULT 0 CHECK (in_library IN (0, 1)), alt TEXT NOT NULL DEFAULT '{}',
      focus_x REAL NOT NULL DEFAULT 0.5, focus_y REAL NOT NULL DEFAULT 0.5,
      uploaded_at INTEGER NOT NULL, sent TEXT) STRICT`,
    `CREATE INDEX files_library ON files (added_at, id) WHERE in_library`,
    /* Staff can restore a former file. Its public address leads to its replacement via files_moved. */
    `CREATE TABLE files_former (
      object TEXT PRIMARY KEY, file_id TEXT NOT NULL REFERENCES files (id),
      public_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, type TEXT NOT NULL, bytes INTEGER NOT NULL CHECK (bytes > 0),
      width INTEGER NOT NULL, height INTEGER NOT NULL, focus_x REAL NOT NULL, focus_y REAL NOT NULL,
      alt TEXT NOT NULL, uploaded_at INTEGER NOT NULL, replaced_at INTEGER NOT NULL) STRICT`,
    `CREATE INDEX files_former_of ON files_former (file_id, replaced_at)`,
    `CREATE TABLE files_moved (
      public_id TEXT PRIMARY KEY, file_id TEXT NOT NULL REFERENCES files (id) ON DELETE CASCADE)
      STRICT, WITHOUT ROWID`,
    `CREATE INDEX files_moved_to ON files_moved (file_id)`,
    /* A weak use keeps a file from the nightly clean-up, and doesn't stop staff from deleting it. */
    `CREATE TABLE files_used (
      file_id TEXT NOT NULL REFERENCES files (id),
      collection TEXT NOT NULL, owner_id TEXT NOT NULL, is_weak INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (file_id, collection, owner_id)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX files_used_by ON files_used (collection, owner_id)`,
    /* Every collection that has ever used a file, for who may see one that nothing uses now. */
    `CREATE TABLE files_had (
      file_id TEXT NOT NULL REFERENCES files (id) ON DELETE CASCADE, collection TEXT NOT NULL,
      PRIMARY KEY (file_id, collection)) STRICT, WITHOUT ROWID`,
    `CREATE TABLE files_deleted (id TEXT PRIMARY KEY, remove_at INTEGER NOT NULL) STRICT`,
    "CREATE INDEX files_due ON files_deleted(remove_at)",
    "CREATE TABLE files_erased (id TEXT PRIMARY KEY) STRICT, WITHOUT ROWID",
    /* An upload of a member of staff that arrives in parts. Its ID becomes that of the file. */
    `CREATE TABLE files_uploads (
      id TEXT PRIMARY KEY, staff_id TEXT NOT NULL,
      name TEXT NOT NULL, type TEXT NOT NULL, bytes INTEGER NOT NULL CHECK (bytes > 0), modified INTEGER NOT NULL,
      is_image INTEGER NOT NULL CHECK (is_image IN (0, 1)), r2_upload TEXT NOT NULL, started_at INTEGER NOT NULL) STRICT`,
    `CREATE INDEX files_uploads_by ON files_uploads (staff_id, bytes)`,
    `CREATE INDEX files_uploads_age ON files_uploads (started_at)`,
    `CREATE TABLE files_upload_parts (
      upload_id TEXT NOT NULL REFERENCES files_uploads (id) ON DELETE CASCADE,
      number INTEGER NOT NULL CHECK (number > 0), etag TEXT NOT NULL,
      PRIMARY KEY (upload_id, number)) STRICT, WITHOUT ROWID`,
    `CREATE TABLE files_upload_receipts (
      file_id TEXT PRIMARY KEY REFERENCES files (id) ON DELETE CASCADE,
      staff_id TEXT NOT NULL, expires_at INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE INDEX files_upload_receipts_due ON files_upload_receipts (expires_at)`,
  ],
  ["ALTER TABLE files_uploads ADD COLUMN state TEXT NOT NULL DEFAULT 'prior'"],
  [
    /* The name and the description without capitals and accents, for the search. It is null
       until `prepareFiles` has read a row that an earlier Runtime wrote. */
    "ALTER TABLE files ADD COLUMN folded TEXT",
    "CREATE INDEX files_to_fold ON files (id) WHERE folded IS NULL",
    /* An earlier Runtime can still change a file, and doesn't know the column. */
    `CREATE TRIGGER files_refold AFTER UPDATE OF name, alt ON files
      WHEN new.folded IS old.folded AND (new.name <> old.name OR new.alt <> old.alt)
      BEGIN UPDATE files SET folded = NULL WHERE id = new.id; END`,
  ],
];
