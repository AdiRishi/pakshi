import { randomUUID } from "node:crypto";

import { SiteDefinitionSchema } from "@repo/definition/schema";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { askDatabase, findBookmark, readAs, travelTo } from "../cloudflare/database.ts";
import { Progress } from "../progress.ts";
import { openRuntime } from "../site/asking/runtime-client.ts";
import { lookAtLiveSite } from "../site/finding/look.ts";
import { quoted } from "./tables.ts";

const readReleases = readAs(
  Schema.Tuple([Schema.Int, Schema.String, Schema.Int, Schema.NullOr(Schema.Int)]),
);
const readNumbers = readAs(Schema.Tuple([Schema.Int]));
const decodeDefinition = Schema.decodeEffect(Schema.fromJsonString(SiteDefinitionSchema));

/**
 * Takes the records of a site back to an earlier time, with what D1 keeps for 30 days. The site's
 * code stays, so the older database has to learn the releases that came later. If that fails, the
 * records of today come back.
 */
export const rewindSite = Effect.fn("rewindSite")(function* (name: string, at: Date) {
  const { runtime, database } = yield* lookAtLiveSite(name);
  const { rules } = yield* (yield* openRuntime(runtime, database))(runtime.live).about;
  const [before] = yield* askDatabase(database, [
    { sql: `SELECT number, definition, prepared_at, live_at FROM pakshi_releases ORDER BY number` },
  ]);
  const releases = yield* readReleases(before);
  const bookmark = yield* findBookmark(database, at);

  const report = yield* Progress;
  yield* report("Taking the database back");
  const wayBack = yield* travelTo(database, bookmark);

  const fit = Effect.gen(function* () {
    yield* report("Making it fit the site's releases");
    // The key from before isn't in the older database.
    const client = (yield* openRuntime(runtime, database))(runtime.live);
    const [rows] = yield* askDatabase(database, [{ sql: `SELECT number FROM pakshi_releases` }]);
    const known = (yield* readNumbers(rows)).flat();
    const later = releases.filter(([number]) => !known.includes(number));
    // At least one, because it also runs the migrations of the live Runtime.
    for (const [, definition] of later.length ? later : releases.slice(-1))
      yield* client.prepare(yield* decodeDefinition(definition).pipe(Effect.orDie));
    yield* askDatabase(database, [
      { sql: `DELETE FROM pakshi_releases` },
      ...releases.map((params) => ({
        sql: `INSERT INTO pakshi_releases (number, definition, prepared_at, live_at)
          VALUES (?, ?, ?, ?)`,
        params,
      })),
      ...rules.without.map((table) => ({ sql: `DELETE FROM ${quoted(table)}` })),
      ...rules.afterwards.map((sql) => ({ sql: sql.replaceAll("$moment", String(at.getTime())) })),
      {
        sql: `INSERT INTO pakshi_restores VALUES (?, ?, ?)`,
        params: [randomUUID(), at.getTime(), yield* Clock.currentTimeMillis],
      },
    ]);
  });
  yield* fit.pipe(Effect.onError(() => Effect.ignore(travelTo(database, wayBack))));
  return { database, wayBack };
});
