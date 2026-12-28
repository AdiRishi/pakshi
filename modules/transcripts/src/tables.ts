import type { Migrations } from "@repo/module/runtime";

export const migrations: Migrations = [
  [
    /* How far each recording is written down. The next piece starts at the second `at`, and in an MP3
       at `byte`, and has `piece_seconds`. `why` tells staff what is in the way. Without news after
       `expected_at`, nobody is working on it any more. After the file was replaced, `round` is another
       one, so that a job which still has the last file changes nothing. */
    `CREATE TABLE transcripts (
      file_id TEXT PRIMARY KEY REFERENCES files (id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK (status IN ('writing', 'failed', 'done')), why TEXT,
      at REAL NOT NULL CHECK (at >= 0), byte INTEGER NOT NULL CHECK (byte >= 0),
      share REAL NOT NULL CHECK (share BETWEEN 0 AND 1), piece_seconds INTEGER NOT NULL CHECK (piece_seconds > 0),
      lease_until INTEGER NOT NULL DEFAULT 0,
      expected_at INTEGER NOT NULL, round TEXT NOT NULL) STRICT`,
    /* What was said in each piece. A piece that is written twice breaks the key. */
    `CREATE TABLE transcripts_pieces (
      file_id TEXT NOT NULL REFERENCES transcripts (file_id) ON DELETE CASCADE,
      at REAL NOT NULL, lines TEXT NOT NULL,
      PRIMARY KEY (file_id, at)) STRICT, WITHOUT ROWID`,
    /* What the model was asked to hear in the last day, where the host pays. It names no recording,
       because what was heard stays paid for when the recording is deleted. */
    `CREATE TABLE transcripts_heard (heard_at INTEGER NOT NULL, seconds REAL NOT NULL CHECK (seconds > 0)) STRICT`,
  ],
];
