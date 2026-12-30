import { eraseAgain, erasedIds } from "@repo/accounts/runtime";
import { checkReleaseData } from "@repo/data/runtime";
import type { SiteDefinition } from "@repo/definition";
import { restoredTable, restoringTable, rewindingTable } from "@repo/definition/hosting";
import { removeErasedFiles } from "@repo/files/runtime";
import {
  activateRelease,
  AddedModules,
  addRelease,
  findRelease,
  pretendReceivers,
} from "@repo/kernel";
import { migrate } from "@repo/module/host";
import { Database, log, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { modeOf, Bindings, SiteObject } from "./bindings.ts";
import { calling, Host } from "./calling.ts";
import { hasTable } from "./has-table.ts";
import { refuseMissing, refuseUndeclared } from "./missing-module.ts";
import { installed, modulesFor } from "./modules.ts";
import { checkPendingWork } from "./pending-work.ts";

/** Half of a site's data looks like all of it, so nothing goes online with that. */
const refuseHalfRestored = Effect.gen(function* () {
  if (yield* hasTable(restoringTable))
    return yield* new Refusal({
      code: "invalid",
      message: "A restore into this site hasn't finished, so not all of its data is there.",
      fix: "Run `npx pakshi restore` again with the same folder, or delete this site and make another one.",
    });
});

/** Only the rewind itself knows what has to go and what has to happen before visitors come back. */
export const refuseHalfRewound = Effect.gen(function* () {
  if (yield* hasTable(rewindingTable))
    return yield* new Refusal({
      code: "invalid",
      message: "The records of this site are from an earlier time, and the rewind hasn't finished.",
      fix: "Run the same `npx pakshi rewind` again, and it goes on.",
    });
});

export const liveRelease = Effect.gen(function* () {
  if (!(yield* hasTable("pakshi_releases"))) return null;
  return yield* findRelease("live").pipe(Effect.catchTag("Refusal", () => Effect.succeed(null)));
});

const readNumbers = rowsOf(Schema.Struct({ number: Schema.Int }));
/** The numbers of all releases that Pakshi keeps. */
export const knownReleases = Effect.gen(function* () {
  if (!(yield* hasTable("pakshi_releases"))) return [];
  const { sql } = yield* Database;
  const rows = yield* readNumbers(sql`SELECT number FROM pakshi_releases ORDER BY number DESC`);
  return rows.map(({ number }) => number);
});

/** Makes the tables that this version of the Runtime needs for a definition. */
const makeFit = Effect.fnUntraced(function* (definition: SiteDefinition | null) {
  const { fault } = yield* AddedModules;
  if (fault) return yield* fault;
  const missing = definition && refuseMissing(definition);
  if (missing) return yield* missing;
  const bound = yield* Bindings;
  yield* migrate(modulesFor(bound), definition);
  if (!definition) return;
  const { parts } = yield* installed;
  for (const part of parts) {
    if (part.prepare) yield* part.prepare(definition);
  }
  if (modeOf(bound) === "local") yield* pretendReceivers(definition);
});

/**
 * For a Runtime that was just deployed, and that no command prepares. It can be too new for the live
 * release, or lack a module that the site added. Then it waits for the next one, and `isReadable` is false.
 */
export const bringUpToDate = Effect.gen(function* () {
  yield* refuseHalfRestored;
  const live = yield* liveRelease.pipe(
    Effect.flatMap((release) => {
      const definition = release?.definition ?? null;
      const missing = definition && refuseMissing(definition);
      return missing ? Effect.fail(missing) : Effect.succeed({ definition, isReadable: true });
    }),
    Effect.catchCause((cause) =>
      Effect.as(log.error("This Runtime can't work with the live release of the site", cause), {
        definition: null,
        isReadable: false,
      }),
    ),
  );
  yield* makeFit(live.definition);
  return live;
});

/** Stores a release that the database fits, and gives its number. The live one goes on. */
export const prepareRelease = Effect.fnUntraced(function* (
  definition: SiteDefinition,
  name: string | null = null,
) {
  yield* refuseHalfRestored;
  const undeclared = refuseUndeclared(definition);
  if (undeclared) return yield* undeclared;
  yield* makeFit(definition);
  const rewind = yield* hasTable(rewindingTable);
  const restored = yield* hasTable(restoredTable);
  if (restored) yield* removeErasedFiles;
  if (rewind || restored) {
    if (rewind) {
      const { sql } = yield* Database;
      const ids = yield* erasedIds;
      for (let i = 0; i < ids.length; i += 1000)
        yield* sql`INSERT OR IGNORE INTO accounts_erased SELECT value FROM json_each(${JSON.stringify(ids.slice(i, i + 1000))})`;
    }
    if (yield* liveRelease) yield* calling({ actor: "business" }, eraseAgain);
  }
  const release = yield* addRelease(definition, name);
  if (restored) {
    const { sql } = yield* Database;
    yield* sql`INSERT OR REPLACE INTO ${sql(restoredTable)} (rowid, id) VALUES (1, ${String(release)})`;
  }
  return release;
});

export const goLive = Effect.fnUntraced(function* (release: number) {
  yield* refuseHalfRewound;
  const { onActivation } = yield* installed;
  const switched = Effect.gen(function* () {
    yield* refuseHalfRestored;
    yield* refuseHalfRewound;
    const before = yield* Effect.catchCause(liveRelease, () => Effect.undefined);
    if (before?.number !== release) yield* checkPendingWork;
    const jobs = yield* onActivation.save(before?.definition);
    yield* activateRelease(release, jobs);
  });
  yield* calling(
    { actor: "business" },
    checkReleaseData(switched.pipe(Effect.catchTag("SqlError", Effect.die))),
  ).pipe(Effect.updateService(Host, (host) => ({ ...host, release })));
  const { sql } = yield* Database;
  yield* sql`DROP TABLE IF EXISTS ${sql(restoredTable)}`;
  (yield* SiteObject).resting.set(false);
});
