import type { Migrations } from "@repo/module/runtime";

export const migrations: Migrations = [
  [
    /* Only the public address contains public_id, so knowing the id of a private file opens nothing.
       Only images have a size, and the others have zeros. */
    `CREATE TABLE files (
      id TEXT PRIMARY KEY, public_id TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL, type TEXT NOT NULL, bytes INTEGER NOT NULL,
      width INTEGER NOT NULL, height INTEGER NOT NULL, unused_since INTEGER) STRICT`,
    `CREATE TABLE files_used (
      file_id TEXT NOT NULL REFERENCES files (id),
      collection TEXT NOT NULL, owner_id TEXT NOT NULL,
      PRIMARY KEY (file_id, collection, owner_id)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX files_used_by ON files_used (collection, owner_id)`,
    /* Gone from the database, and not yet from the bucket. */
    `CREATE TABLE files_deleted (id TEXT PRIMARY KEY) STRICT`,
    /* An upload of a member of staff that arrives in parts. Its ID becomes that of the file. */
    `CREATE TABLE files_uploads (
      id TEXT PRIMARY KEY, staff_id TEXT NOT NULL,
      name TEXT NOT NULL, type TEXT NOT NULL, bytes INTEGER NOT NULL, modified INTEGER NOT NULL,
      is_image INTEGER NOT NULL, r2_upload TEXT NOT NULL, started_at INTEGER NOT NULL) STRICT`,
    `CREATE INDEX files_uploads_by ON files_uploads (staff_id, bytes)`,
    `CREATE TABLE files_upload_parts (
      upload_id TEXT NOT NULL, number INTEGER NOT NULL, etag TEXT NOT NULL,
      PRIMARY KEY (upload_id, number)) STRICT, WITHOUT ROWID`,
  ],
];
