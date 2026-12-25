import type { Migrations } from "@repo/runtime";

export const migrations: Migrations = [
  [
    /* How far each recording is written down. The next piece starts at the second `at`, and in an MP3
       at `byte`, and has `piece_seconds`. `why` tells staff what is in the way. */
    `CREATE TABLE transcripts (
      file_id TEXT PRIMARY KEY REFERENCES files (id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK (status IN ('writing', 'failed', 'done')), why TEXT,
      at REAL NOT NULL, byte INTEGER NOT NULL, share REAL NOT NULL, piece_seconds INTEGER NOT NULL,
      changed_at INTEGER NOT NULL) STRICT`,
    /* What was said in each piece, and how many seconds the model heard for it. A piece that is
       written twice breaks the key. */
    `CREATE TABLE transcripts_pieces (
      file_id TEXT NOT NULL REFERENCES transcripts (file_id) ON DELETE CASCADE,
      at REAL NOT NULL, lines TEXT NOT NULL, heard REAL NOT NULL, heard_at INTEGER NOT NULL,
      PRIMARY KEY (file_id, at)) STRICT, WITHOUT ROWID`,
  ],
];
