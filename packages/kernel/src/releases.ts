import { afterActivation, StoredDefinition } from "@repo/module/host";
import {
  type Release,
  Database,
  type Migrations,
  type Module,
  Refusal,
  rowsOf,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

export const releaseMigrations: Migrations = [
  [
    /* A forgotten release never gives its number to another one, because the object remembers what it
       has read of a release by that number. `name` and `asked_at` are only there for one that the
       Runtime found by itself: see `releaseHeaderName`. */
    `CREATE TABLE pakshi_releases (
      number INTEGER PRIMARY KEY AUTOINCREMENT, definition TEXT NOT NULL,
      prepared_at INTEGER NOT NULL, live_at INTEGER, name TEXT UNIQUE, asked_at INTEGER) STRICT`,
    /* Database.guard writes here to undo a batch, and nothing is ever stored. */
    `CREATE TABLE pakshi_guard (rule TEXT NOT NULL) STRICT`,
    `CREATE TRIGGER pakshi_guard_stops BEFORE INSERT ON pakshi_guard
      BEGIN SELECT RAISE(ABORT, NEW.rule); END`,

    /* One row for each time that this database went back to an older state. Whatever happened outside
       of it between taken_at and restored_at isn't known here, such as payments. */
    `CREATE TABLE pakshi_restores (
      id TEXT PRIMARY KEY, taken_at INTEGER NOT NULL, restored_at INTEGER NOT NULL) STRICT`,
  ],
  [
    `CREATE INDEX pakshi_live_release ON pakshi_releases (live_at DESC, number DESC)
    WHERE live_at IS NOT NULL`,
  ],
];

export const releasesModule: Module = {
  id: "releases",
  migrations: releaseMigrations,
};

const readNames = rowsOf(Schema.Struct({ number: Schema.Int, prepared_at: Schema.Int }));
const readNumber = rowsOf(Schema.Struct({ number: Schema.Int }));
const readStored = rowsOf(Schema.Struct({ number: Schema.Int, definition: StoredDefinition }));

/**
 * Says which release this is, without reading its definition. After a restore, another one can have
 * the same number, and it was prepared at another time.
 */
export const nameRelease = Effect.fnUntraced(function* (number: number | "live") {
  const { sql } = yield* Database;
  const [found] = yield* readNames(
    number === "live"
      ? sql`SELECT number, prepared_at FROM pakshi_releases
          WHERE live_at IS NOT NULL ORDER BY live_at DESC, number DESC LIMIT 1`
      : sql`SELECT number, prepared_at FROM pakshi_releases WHERE number = ${number}`,
  );
  if (found) return found;
  return yield* new Refusal({
    code: "not_found",
    message:
      number === "live"
        ? "No release of this site is live yet. Deploy the website with Pakshi in it, and open this again."
        : `There is no release ${number}.`,
  });
});

/** The release with this number, or the live one. */
export const findRelease = Effect.fn("findRelease")(function* (asked: number | "live") {
  const { sql } = yield* Database;
  const { number } = yield* nameRelease(asked);
  const [release] = yield* readStored(
    sql`SELECT number, definition FROM pakshi_releases WHERE number = ${number}`,
  );
  return release ?? (yield* Effect.die(new Error(`Release ${number} went away.`)));
});

/** The number of the release that calls itself so, or `null`. */
export const findNamedRelease = Effect.fnUntraced(function* (name: string) {
  const { sql } = yield* Database;
  const [found] = yield* readNumber(sql`SELECT number FROM pakshi_releases WHERE name = ${name}`);
  return found?.number ?? null;
});

/** Keeps the release as long as somebody asks as it, also if another one is live. */
export const rememberAsked = Effect.fnUntraced(function* (number: number) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  yield* sql`UPDATE pakshi_releases SET asked_at = ${now} WHERE number = ${number}`;
});

/** Stores a definition as the next release. It answers from now on, but isn't live yet. */
export const addRelease = Effect.fn("addRelease")(function* (
  definition: Release["definition"],
  name: string | null = null,
) {
  const { sql } = yield* Database;
  const text = yield* Schema.encodeEffect(StoredDefinition)(definition).pipe(Effect.orDie);
  const now = yield* Clock.currentTimeMillis;
  const [added] = yield* readNames(sql`INSERT INTO pakshi_releases (definition, prepared_at, name)
    VALUES (${text}, ${now}, ${name}) RETURNING number, prepared_at`);
  return added?.number ?? (yield* Effect.die(new Error("The new release has no number.")));
});

/**
 * Jobs, Studio and events follow this release from now on. A rollback makes an older one live. What
 * `follow` saves is saved with it.
 */
export const activateRelease = Effect.fn("activateRelease")(function* (
  number: number,
  follow: readonly Statement<object>[] = [],
) {
  const { sql, batch, guard } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  yield* batch([
    sql`UPDATE pakshi_releases SET live_at = ${afterActivation(sql, now)} WHERE number = ${number}`,
    sql`UPDATE pakshi_jobs SET state = 'waiting', due_at = ${now}
      WHERE release <= ${number} AND state = 'blocked_release'`,
    guard(
      "no release",
      sql`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM pakshi_releases WHERE number = ${number})`,
    ),
    ...follow,
  ]).pipe(
    Effect.catchTag("RuleBroken", () =>
      Effect.fail(new Refusal({ code: "not_found", message: `There is no release ${number}.` })),
    ),
  );
});
