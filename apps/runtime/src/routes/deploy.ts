import { countPasskeyOwners, linkForAccount } from "@repo/accounts/runtime";
import { acceptedFormats, type SiteDefinition } from "@repo/definition";
import { DeploymentApi } from "@repo/definition/deployment-api";
import { restoredTable, restoringTable, rewindingTable } from "@repo/definition/hosting";
import { simulatedEmailMigrations } from "@repo/email/runtime";
import { activateRelease, addRelease, listGivenUp, findRelease } from "@repo/kernel";
import { keepReleases, migrate } from "@repo/module/host";
import { Database, Refusal } from "@repo/module/runtime";
import { pretendMigrations } from "@repo/payments/pretend";
import { disconnectProviders } from "@repo/payments/runtime";
import { linkForOwner, removeAddresses } from "@repo/staff/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import { Bindings, SiteObject, Versions } from "../bindings.ts";
import { calling, Host } from "../calling.ts";
import { hasTable } from "../has-table.ts";
import { refuseMissing } from "../missing-module.ts";
import { backupRules, modules, whenLive } from "../modules.ts";
import { simulationMigrations } from "../simulation/clock.ts";
import { openCandidate } from "./candidate.ts";
import { orRefuse } from "./only-deployer.ts";

const prepareModules = (definition: SiteDefinition) =>
  Effect.forEach(modules, ({ prepare: fit }) => fit?.(definition) ?? Effect.void, {
    discard: true,
  });

const liveRelease = Effect.gen(function* () {
  if (!(yield* hasTable("pakshi_releases"))) return null;
  return yield* findRelease("live").pipe(Effect.catchTag("Refusal", () => Effect.succeed(null)));
});

const status = Effect.gen(function* () {
  const live = yield* liveRelease;
  const versions = yield* Versions;
  return {
    version: versions.own,
    worker: (yield* Bindings).VERSION?.id ?? null,
    accepts: acceptedFormats,
    live: live && live.number,
    runtimes: { live: versions.live(), all: versions.all },
  };
}).pipe(orRefuse);

const switchRuntime = Effect.fnUntraced(function* (to: string) {
  const versions = yield* Versions;
  if (!versions.all.includes(to))
    return yield* new Refusal({
      code: "not_found",
      message: `This site's Runtime Worker has no version ${to}.`,
      fix: "Deploy the site again.",
    });
  versions.switchTo(to);
  return { live: to };
}, orRefuse);

/** Half of a site's data looks like all of it, so nothing goes online with that. */
const refuseHalfRestored = Effect.gen(function* () {
  if (yield* hasTable(restoringTable))
    return yield* new Refusal({
      code: "invalid",
      message: "A restore into this site hasn't finished, so not all of its data is there.",
      fix: "Run `npx pakshi restore` again with the same folder, or delete this site and make another one.",
    });
});

const prepare = Effect.fnUntraced(function* (definition: SiteDefinition) {
  yield* refuseHalfRestored;
  const missing = refuseMissing(definition);
  if (missing) return yield* missing;
  const simulation = {
    id: "simulation",
    migrations: [...simulationMigrations, ...simulatedEmailMigrations, ...pretendMigrations],
  };
  const all = (yield* Bindings).SIMULATED ? [...modules, simulation] : modules;
  yield* migrate(all);
  yield* prepareModules(definition);
  return { release: yield* addRelease(definition) };
}, orRefuse);

const leftBehind = Effect.fnUntraced(function* (next: SiteDefinition) {
  const keptUntil = (yield* Clock.currentTimeMillis) + keepReleases;
  const live = yield* liveRelease;
  if (!live) return { values: [], remarks: [], keptUntil };
  const found = yield* Effect.forEach(
    modules,
    ({ leavesBehind }) => leavesBehind?.(live.definition, next) ?? Effect.succeed([]),
  );
  const remarks = yield* Effect.forEach(
    modules,
    (module) => module.remarks?.(live.definition, next) ?? Effect.succeed([]),
  );
  return { values: found.flat(), remarks: remarks.flat(), keptUntil };
}, orRefuse);

/** Only the rewind itself knows what has to go and what has to happen before visitors come back. */
const refuseHalfRewound = Effect.gen(function* () {
  if (yield* hasTable(rewindingTable))
    return yield* new Refusal({
      code: "invalid",
      message: "The records of this site are from an earlier time, and the rewind hasn't finished.",
      fix: "Run the same `npx pakshi rewind` again, and it goes on.",
    });
});

const activate = Effect.fnUntraced(function* (release: number) {
  yield* refuseHalfRewound;
  const makeLive = Effect.flatMap(whenLive.save, (jobs) => activateRelease(release, jobs));
  yield* calling({ actor: "business" }, makeLive).pipe(
    Effect.updateService(Host, (host) => ({ ...host, release })),
  );
  const { sql } = yield* Database;
  yield* sql`DROP TABLE IF EXISTS ${sql(restoredTable)}`;
  (yield* SiteObject).resting.set(false);
  return { live: release };
}, orRefuse);

/** What the old key has locked can't be opened with another one, so it goes. */
const renewKey = Effect.fnUntraced(function* (duringRewind: boolean) {
  // If that rewind fails, the old key comes back with the records.
  if (!duringRewind) yield* refuseHalfRewound;
  if (!(yield* hasTable("pakshi_releases")))
    return yield* new Refusal({
      code: "invalid",
      message: "This site has no data yet, so nobody can have its key.",
    });
  const { storage, renewKey: renew } = yield* SiteObject;
  storage.transactionSync(() => {
    for (const statement of backupRules.withoutKey) storage.sql.exec(statement);
    renew();
  });
}, orRefuse);

/** Before the first release is prepared, there are no tables and no staff. */
const removeStaff = Effect.fnUntraced(function* (emails: readonly string[]) {
  if (!(yield* hasTable("staff_users"))) return { removed: [], hasOwner: true, staying: [] };
  return yield* calling({ actor: "business" }, removeAddresses(emails));
});

export const deploymentCalls = HttpApiBuilder.group(DeploymentApi, "deployment", (calls) =>
  calls
    .handle("status", () => status)
    .handle("problems", () =>
      calling({ actor: "business" }, listGivenUp(modules)).pipe(
        // Before the first release is live there is none.
        Effect.catchTag("Refusal", () => Effect.succeed([])),
        Effect.map((problems) => ({ problems })),
        orRefuse,
      ),
    )
    .handle("switchRuntime", ({ payload }) => switchRuntime(payload.to))
    .handle("leftBehind", ({ payload }) => leftBehind(payload))
    .handle("prepare", ({ payload }) => prepare(payload))
    .handle("activate", ({ payload }) => activate(payload.release))
    .handle("disconnect", () =>
      calling({ actor: "business" }, disconnectProviders).pipe(
        // Pakshi only makes one when a release goes live, and there was none.
        Effect.catchTag("Refusal", () => Effect.succeed([])),
        Effect.map((webhooks) => ({ webhooks })),
        orRefuse,
      ),
    )
    .handle("rest", () => Effect.map(SiteObject, ({ resting }) => resting.set(true)))
    .handle("renewKey", ({ payload }) => renewKey(payload.duringRewind))
    .handle("linkForOwner", ({ payload }) =>
      orRefuse(calling({ actor: "business" }, linkForOwner(payload.email, payload.askedBy))),
    )
    .handle("removeStaff", ({ payload }) => orRefuse(removeStaff(payload.emails)))
    .handle("linkForAccount", ({ payload }) =>
      orRefuse(calling({ actor: "business" }, linkForAccount(payload.email))),
    )
    .handle("countPasskeys", () =>
      Effect.map(Effect.orDie(countPasskeyOwners), (people) => ({ people })),
    )
    .handle("openCandidate", ({ query }) =>
      Effect.flatMap(Bindings, (bindings) =>
        Effect.promise(() => openCandidate(bindings, query.path)),
      ),
    ),
);
