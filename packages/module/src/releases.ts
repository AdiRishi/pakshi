import { SiteDefinitionSchema } from "@repo/definition/schema";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Database } from "./database/database.ts";

/**
 * For a check that trusts what an earlier release had. One that visitors never got proves nothing:
 * the live site went on without its rules.
 */
export const releasesThatWereLive = "(SELECT * FROM pakshi_releases WHERE live_at IS NOT NULL)";

/**
 * Release numbers go backwards on rollback. Even in one millisecond, a switch must sort after the
 * last one. Jobs saved between switches sort after the first and at or before the next.
 */
export const afterActivation = (sql: SqlClient, now: number) =>
  sql`max(${now}, coalesce((SELECT max(live_at) + 1 FROM pakshi_releases
    WHERE live_at IS NOT NULL), ${now}))`;

/** A site's definition, as a release keeps it. */
export const StoredDefinition = Schema.fromJsonString(SiteDefinitionSchema);

/** Of all releases that can still go online again. */
export const storedDefinitions = Effect.gen(function* () {
  const { sql } = yield* Database;
  const rows = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ definition: StoredDefinition }),
    execute: () => sql`SELECT definition FROM pakshi_releases`,
  })();
  return rows.map(({ definition }) => definition);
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
    AND coalesce(asked_at, 0) < ${before}
    AND (live_at IS NULL OR ${before} > coalesce(
      (SELECT min(n.live_at) FROM pakshi_releases n WHERE n.live_at > r.live_at), ${now}))`;
  yield* sql`DELETE FROM pakshi_jobs WHERE state = 'blocked_release'
    AND release NOT IN (SELECT number FROM pakshi_releases)`;
});
