import { createDeployers } from "@repo/definition";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

import type { Release } from "./calls/call.ts";
import { Database } from "./database/database.ts";
import type { Migrations } from "./database/migrations.ts";
import type { Module } from "./module.ts";
import { Refusal } from "./refusal.ts";

export const releaseMigrations: Migrations = [
  [
    `CREATE TABLE pakshi_releases (
      number INTEGER PRIMARY KEY, definition TEXT NOT NULL,
      prepared_at INTEGER NOT NULL, live_at INTEGER) STRICT`,
    /* Database.guard writes here to undo a batch, and nothing is ever stored. */
    `CREATE TABLE pakshi_guard (rule TEXT NOT NULL) STRICT`,
    `CREATE TRIGGER pakshi_guard_stops BEFORE INSERT ON pakshi_guard
      BEGIN SELECT RAISE(ABORT, NEW.rule); END`,
  ],
  [
    /* One row for each time that this database went back to an older state. Whatever happened outside
       of it between taken_at and restored_at isn't known here, such as payments. */
    `CREATE TABLE pakshi_restores (
      id TEXT PRIMARY KEY, taken_at INTEGER NOT NULL, restored_at INTEGER NOT NULL) STRICT`,
  ],
  // On Pakshi Cloud nothing else makes it, and the rule for a backup names it.
  [createDeployers],
];

export const releasesModule: Module = {
  id: "releases",
  migrations: releaseMigrations,
  backup: { without: ["pakshi_deployers"] },
};

/**
 * For a check that trusts what an earlier release had. One that visitors never got proves nothing:
 * the live site went on without its rules.
 */
export const releasesThatWereLive = "(SELECT * FROM pakshi_releases WHERE live_at IS NOT NULL)";

const Definition = Schema.fromJsonString(SiteDefinitionSchema);
const Stored = Schema.Struct({ number: Schema.Int, definition: Definition });

/** The release with this number, or the live one. */
export const findRelease = Effect.fn("findRelease")(function* (number: number | "live") {
  const { sql } = yield* Database;
  const read = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Stored,
    execute: () =>
      number === "live"
        ? sql`SELECT number, definition FROM pakshi_releases
            WHERE live_at IS NOT NULL ORDER BY live_at DESC, number DESC LIMIT 1`
        : sql`SELECT number, definition FROM pakshi_releases WHERE number = ${number}`,
  });
  return yield* read().pipe(
    Effect.catchTag("NoSuchElementError", () =>
      Effect.fail(
        new Refusal({
          code: "not_found",
          message:
            number === "live"
              ? "This site has no live release yet."
              : `There is no release ${number}.`,
        }),
      ),
    ),
  );
});

/** Of all releases that can still go online again. */
export const storedDefinitions = Effect.gen(function* () {
  const { sql } = yield* Database;
  const rows = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ definition: Definition }),
    execute: () => sql`SELECT definition FROM pakshi_releases`,
  })();
  return rows.map(({ definition }) => definition);
});

/** Stores a definition as the next release. It answers from now on, but isn't live yet. */
export const addRelease = Effect.fn("addRelease")(function* (definition: Release["definition"]) {
  const { sql } = yield* Database;
  const text = yield* Schema.encodeEffect(Definition)(definition).pipe(Effect.orDie);
  const now = yield* Clock.currentTimeMillis;
  const [added] = yield* sql<{ number: number }>`INSERT INTO pakshi_releases
    (number, definition, prepared_at)
    SELECT coalesce(max(number), 0) + 1, ${text}, ${now} FROM pakshi_releases RETURNING number`;
  if (!added) return yield* Effect.die(new Error("D1 didn't return the number of the release."));
  return added.number;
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
    sql`UPDATE pakshi_releases SET live_at = ${now} WHERE number = ${number}`,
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

/** Also how long the values are kept that only an earlier release uses. */
export const keepReleases = 30 * 86_400_000;

/**
 * A rollback to a release that was live in the last 30 days still works. Each was live until the
 * next one was, however long ago it began.
 */
export const forgetOldReleases = Effect.gen(function* () {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const before = now - keepReleases;
  yield* sql`DELETE FROM pakshi_releases AS r WHERE prepared_at < ${before}
    AND (live_at IS NULL OR ${before} > coalesce(
      (SELECT min(n.live_at) FROM pakshi_releases n WHERE n.live_at > r.live_at), ${now}))`;
});
