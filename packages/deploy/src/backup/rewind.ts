import { randomUUID } from "node:crypto";

import type { SiteDefinition } from "@repo/definition";
import type { AboutRuntime } from "@repo/definition/deployment-api";
import { restoredTable, rewindingTable, quoted } from "@repo/definition/hosting";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { report } from "../progress.ts";
import type { Moment, RestoreSource } from "../site/asking/runtime-client.ts";
import { type KnownError, NotTakenBack, RestoreRefused } from "./errors.ts";
import { type AskDatabase, readAs } from "./progress.ts";
import { readStaffRevision } from "./staff.ts";

const readReleases = readAs(
  Schema.Tuple([
    Schema.Int,
    Schema.String,
    Schema.Int,
    Schema.NullOr(Schema.Int),
    Schema.NullOr(Schema.String),
  ]),
);
const readNumbers = readAs(Schema.Tuple([Schema.Int]));
const decodeDefinition = Schema.decodeEffect(Schema.fromJsonString(SiteDefinitionSchema));

/** What a rewind asks a version of the Runtime, which alone can open the site's database. */
interface RuntimeToRewind<E, R> {
  readonly status: Effect.Effect<{ readonly runtimes: { readonly live: string } }, E, R>;
  readonly about: Effect.Effect<typeof AboutRuntime.Type, E, R>;
  readonly restoreSource: Effect.Effect<RestoreSource, E, R>;
  readonly prepare: (definition: SiteDefinition) => Effect.Effect<number, E, R>;
  readonly switchRuntime: (to: string) => Effect.Effect<unknown, E, R>;
  readonly askDatabase: AskDatabase<E, R>;
  /** `key` names the one that the site signs with. */
  readonly momentNow: Effect.Effect<{ readonly key: string }, E, R>;
  readonly renewKey: (when: { readonly duringRewind: true }) => Effect.Effect<void, E, R>;
  readonly goTo: (bookmark: string, wayBack: Moment | null) => Effect.Effect<void, E, R>;
}

/**
 * Takes a database back to a moment that Cloudflare still has. The site's code stays, so the older
 * database has to learn the releases that came later. If that fails, today's records come back. It
 * fails with `NotTakenBack` if they didn't, and then somebody has to go to `wayBack` again.
 *
 * The row that names the live version of the Runtime goes back with the database. Before an
 * upgrade of Pakshi it named another version, which the script may still have, and the site was
 * built for today's. So after the step back, every request names today's version, and one makes it the
 * live one again. The object itself closes the site before it answers anybody.
 * `open` gives the Runtime, or one version of it by name.
 */
export const rewindDatabase = Effect.fn("rewindDatabase")(function* <E extends KnownError, R>(
  open: (version?: string) => RuntimeToRewind<E, R>,
  {
    at,
    bookmark,
    wayBack,
  }: {
    readonly at: Date;
    /** The moment of that time. */
    readonly bookmark: string;
    /** The moment of now. */
    readonly wayBack: Moment;
  },
) {
  const today = (yield* open().status).runtimes.live;
  const { about, restoreSource, prepare, switchRuntime, askDatabase, momentNow, renewKey, goTo } =
    open(today);
  const access = Effect.gen(function* () {
    const { migrations, rules } = yield* about;
    const staff = yield* readStaffRevision(migrations, askDatabase);
    if (!("accounts" in migrations) && !("access" in migrations))
      return { staff, rules, grants: null, blocks: null };
    const { accessRevision, blockRevision } = yield* restoreSource;
    if ("accounts" in migrations && blockRevision === undefined) {
      const [people] = yield* askDatabase([{ sql: "SELECT 1 FROM accounts LIMIT 1" }]);
      if (people?.length)
        return yield* new RestoreRefused({
          reason: "Pakshi couldn't check account blocks. Update the Runtime and retry the rewind.",
        });
    }
    return { staff, rules, grants: accessRevision, blocks: blockRevision ?? null };
  });
  const current = yield* access;
  const [before] = yield* askDatabase([
    {
      sql: `SELECT number, definition, prepared_at, live_at, name FROM pakshi_releases ORDER BY number`,
    },
  ]);
  const releases = yield* readReleases(before);
  const { key } = yield* momentNow;

  const work = Effect.gen(function* () {
    yield* report("Taking the records back to the earlier time");
    yield* goTo(bookmark, wayBack);
    const [rows] = yield* askDatabase([{ sql: `SELECT number FROM pakshi_releases` }]);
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
    const { staff, grants, blocks, rules } = yield* access;
    if (staff !== current.staff)
      return yield* new RestoreRefused({
        reason:
          "Studio access has changed since that time. Choose a later time so the rewind keeps current staff access and ownership.",
      });
    if (grants !== current.grants || blocks !== current.blocks)
      return yield* new RestoreRefused({
        reason:
          "Account access has changed since that time. Choose a later time so the rewind keeps current grants and account blocks.",
      });
    // Somebody has renewed the key since, maybe because another person had the old one.
    if ((yield* momentNow).key !== key) yield* renewKey({ duringRewind: true });
    yield* askDatabase([
      { sql: `DELETE FROM pakshi_releases` },
      ...releases.map((params) => ({
        sql: `INSERT INTO pakshi_releases (number, definition, prepared_at, live_at, name)
          VALUES (?, ?, ?, ?, ?)`,
        params,
      })),
      ...rules.without.map((table) => ({ sql: `DELETE FROM ${quoted(table)}` })),
      // The rules read there which time the database shows.
      {
        sql: `INSERT INTO pakshi_restores VALUES (?, ?, ?)`,
        params: [randomUUID(), at.getTime(), yield* Clock.currentTimeMillis],
      },
      ...rules.afterwards.map((sql) => ({ sql })),
      ...[restoredTable, rewindingTable].map((table) => ({ sql: `DROP TABLE IF EXISTS ${table}` })),
    ]);
  });
  const goBack = goTo(wayBack.bookmark, null);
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
