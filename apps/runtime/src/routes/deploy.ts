import { linkForAccount } from "@repo/accounts/runtime";
import { acceptedFormats, restoringTable, type SiteDefinition } from "@repo/definition";
import { DeploymentApi } from "@repo/definition/deployment-api";
import { simulatedEmailMigrations } from "@repo/email/runtime";
import { pretendMigrations } from "@repo/payments/pretend";
import { disconnectProviders } from "@repo/payments/runtime";
import { Database, Refusal } from "@repo/runtime";
import { activateRelease, addRelease, findRelease, migrate } from "@repo/runtime/host";
import { linkForOwner } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerRequest from "effect/http/HttpServerRequest";

import { bindings } from "../bindings.ts";
import { calling, Host } from "../calling.ts";
import { modules, whenLive } from "../modules.ts";
import { simulationMigrations } from "../simulation/queue.ts";
import { openCandidate } from "./candidate.ts";
import { orRefuse } from "./only-deployer.ts";

const prepareModules = (definition: SiteDefinition) =>
  Effect.forEach(modules, ({ prepare: fit }) => fit?.(definition) ?? Effect.void, {
    discard: true,
  });

const status = findRelease("live").pipe(
  Effect.map(({ number }) => number),
  // A new database has no releases yet, or not even their table.
  Effect.catchTags({
    Refusal: () => Effect.succeed(null),
    SqlError: () => Effect.succeed(null),
  }),
  Effect.map((live) => ({ version: bindings.PAKSHI_VERSION, accepts: acceptedFormats, live })),
  orRefuse,
);

/** Half of a site's data looks like all of it, so nothing goes online with that. */
const refuseHalfRestored = Effect.gen(function* () {
  const { sql } = yield* Database;
  const found = yield* sql`SELECT 1 FROM sqlite_schema WHERE name = ${restoringTable}`;
  if (found.length)
    return yield* new Refusal({
      code: "invalid",
      message: "A restore into this site hasn't finished, so not all of its data is there.",
      fix: "Run `npx pakshi restore` again with the same folder, or delete this site and make another one.",
    });
});

const prepare = Effect.fnUntraced(function* (definition: SiteDefinition) {
  yield* refuseHalfRestored;
  const simulation = {
    id: "simulation",
    migrations: [...simulationMigrations, ...simulatedEmailMigrations, ...pretendMigrations],
  };
  const all = bindings.SIMULATED ? [...modules, simulation] : modules;
  yield* migrate(all.map(({ id, migrations }) => ({ module: id, migrations })));
  yield* prepareModules(definition);
  return { release: yield* addRelease(definition) };
}, orRefuse);

const activate = Effect.fnUntraced(function* (release: number) {
  const makeLive = Effect.flatMap(whenLive.save, (jobs) => activateRelease(release, jobs));
  yield* calling({}, makeLive).pipe(Effect.updateService(Host, (host) => ({ ...host, release })));
  return { live: release };
}, orRefuse);

const ownerLink = Effect.fnUntraced(function* (
  email: string,
  request: HttpServerRequest.HttpServerRequest,
) {
  const { origin } = new URL((yield* HttpServerRequest.toWeb(request)).url);
  return yield* calling({}, linkForOwner(origin, email));
}, orRefuse);

export const deploymentCalls = HttpApiBuilder.group(DeploymentApi, "deployment", (calls) =>
  calls
    .handle("status", () => status)
    .handle("prepare", ({ payload }) => prepare(payload))
    .handle("activate", ({ payload }) => activate(payload.release))
    .handle("disconnect", () =>
      calling({}, disconnectProviders).pipe(
        // Pakshi only makes one when a release goes live, and there was none.
        Effect.catchTag("Refusal", () => Effect.succeed([])),
        Effect.map((webhooks) => ({ webhooks })),
        orRefuse,
      ),
    )
    .handle("linkForOwner", ({ payload, request }) => ownerLink(payload.email, request))
    .handle("linkForAccount", ({ payload }) => orRefuse(calling({}, linkForAccount(payload.email))))
    .handle("openCandidate", ({ query }) => Effect.promise(() => openCandidate(query.path))),
);
