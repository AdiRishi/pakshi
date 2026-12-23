import type { ModuleMigration } from "@repo/migrations";

export const migrations = [
  {
    owner: "forms",
    id: 1,
    statements: [
      `CREATE TABLE IF NOT EXISTS forms_revisions (
        form TEXT NOT NULL,
        revision INTEGER NOT NULL,
        questions TEXT NOT NULL,
        PRIMARY KEY (form, revision)
      ) STRICT`,
      `CREATE TABLE IF NOT EXISTS forms_drafts (
        form TEXT PRIMARY KEY,
        version INTEGER NOT NULL,
        questions TEXT NOT NULL
      ) STRICT`,
      `CREATE TABLE IF NOT EXISTS forms_submissions (
        receipt TEXT PRIMARY KEY,
        form TEXT NOT NULL,
        revision INTEGER NOT NULL,
        idempotency_key TEXT NOT NULL,
        owner TEXT NOT NULL,
        answers TEXT NOT NULL,
        submitted_at INTEGER NOT NULL,
        UNIQUE (form, idempotency_key),
        FOREIGN KEY (form, revision) REFERENCES forms_revisions(form, revision)
      ) STRICT`,
      `CREATE INDEX IF NOT EXISTS forms_recent
        ON forms_submissions(submitted_at DESC, receipt DESC)`,
      `CREATE INDEX IF NOT EXISTS forms_by_form
        ON forms_submissions(form, submitted_at DESC, receipt DESC)`,
      `CREATE TABLE IF NOT EXISTS forms_inbox (
        receipt TEXT PRIMARY KEY REFERENCES forms_submissions(receipt),
        read INTEGER NOT NULL CHECK (read IN (0, 1)),
        archived INTEGER NOT NULL CHECK (archived IN (0, 1))
      ) STRICT`,
      `CREATE TABLE IF NOT EXISTS forms_retention (
        form TEXT PRIMARY KEY,
        days INTEGER NOT NULL CHECK (days IN (30, 90, 365))
      ) STRICT`,
      `CREATE TABLE IF NOT EXISTS forms_tombstones (
        form TEXT NOT NULL,
        key_hash TEXT NOT NULL,
        receipt TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        answers_mac TEXT NOT NULL,
        submitted_at INTEGER NOT NULL,
        UNIQUE (form, key_hash)
      ) STRICT`,
      `CREATE TABLE IF NOT EXISTS forms_uploads (
        id TEXT PRIMARY KEY,
        form TEXT NOT NULL,
        revision INTEGER NOT NULL,
        question TEXT NOT NULL,
        owner TEXT NOT NULL,
        filename TEXT NOT NULL,
        type TEXT NOT NULL,
        size INTEGER NOT NULL CHECK(size BETWEEN 1 AND 8388608),
        expires_at INTEGER NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('receiving','writing','ready','discarding')),
        receipt TEXT REFERENCES forms_submissions(receipt),
        UNIQUE(receipt, question),
        FOREIGN KEY(form, revision) REFERENCES forms_revisions(form, revision),
        CHECK(receipt IS NULL OR status='ready')
      ) STRICT`,
      `CREATE INDEX IF NOT EXISTS forms_pending_uploads
        ON forms_uploads(expires_at, owner, size) WHERE receipt IS NULL`,
    ],
  },
  {
    owner: "forms",
    id: 2,
    adoptIf: `SELECT 1 FROM pragma_table_info('forms_submissions')
      WHERE name='locale' AND type='TEXT' AND "notnull"=0`,
    statements: ["ALTER TABLE forms_submissions ADD COLUMN locale TEXT"],
  },
  {
    owner: "forms",
    id: 3,
    // The unread index predates the trigger that covers submissions from older writers.
    adoptIf: `SELECT 1 WHERE EXISTS (
      SELECT 1 FROM sqlite_schema WHERE type='index' AND name='forms_unread' AND tbl_name='forms_inbox'
    ) AND EXISTS (
      SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='forms_add_to_inbox' AND tbl_name='forms_submissions'
    )`,
    statements: [
      `INSERT OR IGNORE INTO forms_inbox (receipt, read, archived)
        SELECT receipt, 0, 0 FROM forms_submissions`,
      `CREATE TRIGGER IF NOT EXISTS forms_add_to_inbox AFTER INSERT ON forms_submissions
        BEGIN INSERT INTO forms_inbox (receipt, read, archived) VALUES (NEW.receipt, 0, 0); END`,
      "CREATE INDEX IF NOT EXISTS forms_unread ON forms_inbox(read) WHERE read = 0 AND archived = 0",
    ],
  },
] satisfies readonly ModuleMigration[];
