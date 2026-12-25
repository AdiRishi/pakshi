import { randomUUID } from "node:crypto";

import type { SiteDefinition } from "@repo/definition";
import type { AboutRuntime } from "@repo/definition/deployment-api";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { askDatabase, readAs, travelTo } from "../cloudflare/database.ts";
import { Progress } from "../progress.ts";
import { type KnownError, NotTakenBack } from "./errors.ts";
import { quoted } from "./tables.ts";

const readReleases = readAs(
  Schema.Tuple([Schema.Int, Schema.String, Schema.Int, Schema.NullOr(Schema.Int)]),
);
const readNumbers = readAs(Schema.Tuple([Schema.Int]));
const decodeDefinition = Schema.decodeEffect(Schema.fromJsonString(SiteDefinitionSchema));

/** What a rewind asks the live Runtime. */
interface RuntimeToRewind<E, R> {
  readonly about: Effect.Effect<typeof AboutRuntime.Type, E, R>;
  readonly prepare: (definition: SiteDefinition) => Effect.Effect<number, E, R>;
}

/**
 * Takes a database back to a state that D1 still has. The site's code stays, so the older database
 * has to learn the releases that came later. If that fails, today's records come back. It fails with
 * `NotTakenBack` if they didn't, and then somebody has to go to `wayBack` again.
 */
export const rewindDatabase = Effect.fn("rewindDatabase")(function* <
  E extends KnownError,
  R,
  E2 extends KnownError,
  R2,
>(
  database: string,
  {
    at,
    bookmark,
    wayBack,
    openRuntime,
  }: {
    readonly at: Date;
    /** The state of the database at that time, from `findBookmark`. */
    readonly bookmark: string;
    /** Its state now, from `currentBookmark`. */
    readonly wayBack: string;
    /** With a new key each time, because the key from before isn't in the older database. */
    readonly openRuntime: Effect.Effect<RuntimeToRewind<E, R>, E2, R2>;
  },
) {
  const { rules } = yield* (yield* openRuntime).about;
  const [before] = yield* askDatabase(database, [
    { sql: `SELECT number, definition, prepared_at, live_at FROM pakshi_releases ORDER BY number` },
  ]);
  const releases = yield* readReleases(before);
  const report = yield* Progress;

  const work = Effect.gen(function* () {
    yield* report("Taking the database back");
    yield* travelTo(database, bookmark);
    yield* report("Making it fit the site's releases");
    const { prepare } = yield* openRuntime;
    const [rows] = yield* askDatabase(database, [{ sql: `SELECT number FROM pakshi_releases` }]);
    const known = (yield* readNumbers(rows)).flat();
    const later = releases.filter(([number]) => !known.includes(number));
    const live = releases.filter(([, , , liveAt]) => liveAt !== null).slice(-1);
    // Always the last one that was live, because it also runs the migrations of the live Runtime.
    for (const [, definition, , liveAt] of new Set([...later, ...live]))
      yield* decodeDefinition(definition).pipe(
        Effect.orDie,
        Effect.flatMap(prepare),
        // Visitors never got it. It was refused before, or it is only a preview.
        Effect.catchIf(
          ({ _tag }) => _tag === "DefinitionRefused" && liveAt === null,
          () => Effect.void,
        ),
      );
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
  const goBack = travelTo(database, wayBack);
  yield* work.pipe(
    Effect.onInterrupt(() => Effect.ignore(goBack)),
    // Also if the first request failed, because only its answer can have been lost.
    Effect.catch((error) =>
      Effect.matchEffect(goBack, {
        onSuccess: () => Effect.fail(error),
        onFailure: () => Effect.fail(new NotTakenBack({ reason: error.message })),
      }),
    ),
  );
});
