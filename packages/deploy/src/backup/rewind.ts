import type { SiteDefinition } from "@repo/definition";
import type { AboutRuntime } from "@repo/definition/deployment-api";
import { restoredTable, rewindingTable } from "@repo/definition/hosting";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { report } from "../progress.ts";
import { type KnownError, NotTakenBack } from "./errors.ts";
import { type AskDatabase, readAs } from "./progress.ts";
import { quoted } from "./tables.ts";

const readReleases = readAs(
  Schema.Tuple([Schema.Int, Schema.String, Schema.Int, Schema.NullOr(Schema.Int)]),
);
const readNumbers = readAs(Schema.Tuple([Schema.Int]));
const decodeDefinition = Schema.decodeEffect(Schema.fromJsonString(SiteDefinitionSchema));

/** Closes the site. An empty table says that the records are still those of today. */
export const createRewinding = `CREATE TABLE IF NOT EXISTS ${rewindingTable} (way_back TEXT NOT NULL)`;

/** What a rewind asks a version of the Runtime, which alone can open the site's database. */
interface RuntimeToRewind<E, R> {
  readonly status: Effect.Effect<{ readonly runtimes: { readonly live: string } }, E, R>;
  readonly about: Effect.Effect<typeof AboutRuntime.Type, E, R>;
  readonly prepare: (definition: SiteDefinition) => Effect.Effect<number, E, R>;
  readonly switchRuntime: (to: string) => Effect.Effect<unknown, E, R>;
  readonly askDatabase: AskDatabase<E, R>;
  /** `key` names the one that the site signs with. */
  readonly momentNow: Effect.Effect<{ readonly key: string }, E, R>;
  readonly renewKey: Effect.Effect<void, E, R>;
  readonly goTo: (bookmark: string) => Effect.Effect<void, E, R>;
}

/**
 * Takes a database back to a moment that Cloudflare still has. The site's code stays, so the older
 * database has to learn the releases that came later. If that fails, today's records come back. It
 * fails with `NotTakenBack` if they didn't, and then somebody has to go to `wayBack` again.
 *
 * The row that names the live version of the Runtime goes back with the database. Before an
 * upgrade of Pakshi it named another version, which the script may still have, and the site was
 * built for today's. So after the step back, every request names today's version. The first one
 * closes the site to everybody else, and the second one makes that version the live one again.
 * `open` gives the Runtime, or one version of it by name.
 */
export const rewindDatabase = Effect.fn("rewindDatabase")(function* <E extends KnownError, R>(
  open: (version?: string) => RuntimeToRewind<E, R>,
  {
    id,
    at,
    bookmark,
    wayBack,
  }: {
    /** `pakshi_restores` has it once the rewind is over. */
    readonly id: string;
    readonly at: Date;
    /** The moment of that time. */
    readonly bookmark: string;
    /** The moment of now. */
    readonly wayBack: string;
  },
) {
  const today = (yield* open().status).runtimes.live;
  const { about, prepare, switchRuntime, askDatabase, momentNow, renewKey, goTo } = open(today);
  const { rules } = yield* about;
  const [before] = yield* askDatabase([
    { sql: `SELECT number, definition, prepared_at, live_at FROM pakshi_releases ORDER BY number` },
  ]);
  const releases = yield* readReleases(before);
  const { key } = yield* momentNow;

  const work = Effect.gen(function* () {
    yield* report("Taking the records back to the earlier time");
    yield* goTo(bookmark);
    const [, , , rows] = yield* askDatabase([
      { sql: createRewinding },
      { sql: `DELETE FROM ${rewindingTable}` },
      { sql: `INSERT INTO ${rewindingTable} VALUES (?)`, params: [wayBack] },
      { sql: `SELECT number FROM pakshi_releases` },
    ]);
    yield* switchRuntime(today);
    yield* report("Bringing them up to date with the site");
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
    // Somebody has renewed the key since, maybe because another person had the old one.
    if ((yield* momentNow).key !== key) yield* renewKey;
    yield* askDatabase([
      { sql: `DELETE FROM pakshi_releases` },
      ...releases.map((params) => ({
        sql: `INSERT INTO pakshi_releases (number, definition, prepared_at, live_at)
          VALUES (?, ?, ?, ?)`,
        params,
      })),
      ...rules.without.map((table) => ({ sql: `DELETE FROM ${quoted(table)}` })),
      // The rules read there which time the database shows.
      {
        sql: `INSERT INTO pakshi_restores VALUES (?, ?, ?)`,
        params: [id, at.getTime(), yield* Clock.currentTimeMillis],
      },
      ...rules.afterwards.map((sql) => ({ sql })),
      ...[restoredTable, rewindingTable].map((table) => ({ sql: `DROP TABLE IF EXISTS ${table}` })),
    ]);
  });
  const goBack = goTo(wayBack);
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
