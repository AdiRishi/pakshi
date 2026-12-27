import type { DatabaseSync } from "node:sqlite";

import type { SiteDefinition } from "@repo/definition";

/** Tables of every kind that a module can have, with enough rows for several pages. */
export function fillShop(
  sql: DatabaseSync,
  files: Map<string, Uint8Array>,
  people: number,
  definition: SiteDefinition,
  bucket = "shop-files",
) {
  sql.exec(`
    CREATE TABLE pakshi_migrations (
      module TEXT NOT NULL, number INTEGER NOT NULL, checksum TEXT NOT NULL,
      PRIMARY KEY (module, number)) STRICT;
    INSERT INTO pakshi_migrations VALUES ('shop', 1, 'shop'), ('backups', 1, 'backups');
    CREATE TABLE pakshi_backups (source TEXT NOT NULL DEFAULT (lower(hex(randomblob(16))))) STRICT;
    INSERT INTO pakshi_backups DEFAULT VALUES;
    CREATE TABLE pakshi_restores (
      id TEXT PRIMARY KEY, taken_at INTEGER NOT NULL, restored_at INTEGER NOT NULL) STRICT;
    CREATE TABLE pakshi_releases (
      number INTEGER PRIMARY KEY, definition TEXT NOT NULL,
      prepared_at INTEGER NOT NULL, live_at INTEGER, name TEXT UNIQUE) STRICT;
    CREATE TABLE bookings (
      person TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE, night INTEGER NOT NULL,
      token TEXT, PRIMARY KEY (person, night)) STRICT, WITHOUT ROWID;
    CREATE TABLE people (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, credit REAL NOT NULL,
      second_step INTEGER NOT NULL, about TEXT) STRICT;
    CREATE TRIGGER booking_tokens AFTER INSERT ON bookings WHEN NEW.token IS NULL
      BEGIN UPDATE bookings SET token = lower(hex(randomblob(4)))
        WHERE person = NEW.person AND night = NEW.night; END;
    CREATE INDEX people_credit ON people (credit);
    CREATE TABLE settings (value TEXT NOT NULL) STRICT;
    CREATE TABLE sessions (id TEXT PRIMARY KEY) STRICT;
    CREATE TABLE work (id TEXT PRIMARY KEY, due_at INTEGER NOT NULL) STRICT;
    CREATE TABLE photos (key TEXT PRIMARY KEY, bytes INTEGER NOT NULL) STRICT;
    WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${people})
      INSERT INTO people SELECT printf('p%05d', i), i || '@shop.example', i * 1.5, 1, NULL FROM n;
    INSERT INTO bookings (person, night) SELECT id, 1 FROM people;
    UPDATE people SET about = printf('%.*c', 1950000, '"') WHERE id = 'p00007';
    INSERT INTO settings VALUES (
      'it''s "open" ☕;' || char(10) || 'INSERT INTO "x";' || char(8232, 0) || 'really');
    INSERT INTO sessions VALUES ('secret');
    INSERT INTO work VALUES ('now', 1), ('in a year', ${Date.UTC(2100, 0)});
    INSERT INTO photos VALUES ('files/a', 5), ('files/b', 5);`);
  sql
    .prepare("INSERT INTO pakshi_releases VALUES (1, ?, 0, 0, NULL)")
    .run(JSON.stringify(definition));
  files.set(`${bucket}/files/a`, Buffer.from("photo"));
  files.set(`${bucket}/files/b`, Buffer.from("other"));
}

/** What visitors do between two requests of a backup. */
export function doBusiness(sql: DatabaseSync, turn: number) {
  const early = `p${String((turn % 900) + 10).padStart(5, "0")}`;
  const late = `p${String(2400 - (turn % 900)).padStart(5, "0")}`;
  sql.exec(`BEGIN;
    UPDATE people SET credit = credit - 1 WHERE id = '${early}';
    UPDATE people SET credit = credit + 1 WHERE id = '${late}';
    UPDATE people SET email = 'moving' WHERE id = '${early}';
    UPDATE people SET email = 'was ' || '${turn}' WHERE id = '${late}';
    UPDATE people SET email = 'moved to ${turn}' WHERE id = '${early}';
    DELETE FROM people WHERE id = printf('p%05d', 1000 + ${turn});
    INSERT INTO people VALUES ('a${turn}', 'a${turn}@shop.example', 0, 1, NULL);
    INSERT INTO people VALUES ('z${turn}', 'z${turn}@shop.example', 0, 1, NULL);
    INSERT INTO bookings (person, night) VALUES ('z${turn}', 2), ('a${turn}', 3);
    UPDATE settings SET value = 'turn ${turn}';
    COMMIT`);
}

const kept = {
  people: "id, email, credit, about",
  bookings: "person, night, token",
  settings: "value",
  photos: "key, bytes",
};

/** Everything that a backup has to keep, as text that can be compared. */
export const contentOf = (sql: DatabaseSync) =>
  JSON.stringify(
    Object.entries(kept).map(([table, columns]) =>
      sql
        .prepare(
          `SELECT ${columns} FROM ${table} ORDER BY 1, 2`.replace(
            "settings ORDER BY 1, 2",
            "settings",
          ),
        )
        .all(),
    ),
  );
