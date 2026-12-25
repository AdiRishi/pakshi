import { linkForAccount } from "@repo/accounts/runtime";
import { acceptedFormats, restoringTable, type SiteDefinition } from "@repo/definition";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import { simulatedEmailMigrations } from "@repo/email/runtime";
import { pretendMigrations } from "@repo/payments/pretend";
import { disconnectProviders } from "@repo/payments/runtime";
import { Database, Refusal } from "@repo/runtime";
import {
  activateRelease,
  addRelease,
  decodeInput,
  findRelease,
  migrate,
  type MigrationFailed,
} from "@repo/runtime/host";
import { linkForOwner } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { bindings } from "../bindings.ts";
import { calling, Host } from "../calling.ts";
import { modules, whenLive } from "../modules.ts";
import { simulationMigrations } from "../simulation/queue.ts";
import { onlyDeployer } from "./only-deployer.ts";

const decodeDefinition = decodeInput(SiteDefinitionSchema);
const decodeRelease = decodeInput(Schema.Struct({ release: Schema.Int }));

const decodeEmail = decodeInput(Schema.Struct({ email: Schema.String }));

const prepareModules = (definition: SiteDefinition) =>
  Effect.forEach(modules, ({ prepare: fit }) => fit?.(definition) ?? Effect.void, {
    discard: true,
  });

const refused = (error: Refusal | MigrationFailed) => {
  const fix = error._tag === "Refusal" && error.fix !== undefined ? ` ${error.fix}` : "";
  return Effect.succeed(
    HttpServerResponse.jsonUnsafe({ refused: error.message + fix }, { status: 422 }),
  );
};

const status = HttpRouter.add(
  "GET",
  "/deploy/status",
  onlyDeployer(
    findRelease("live").pipe(
      Effect.map(({ number }) => number),
      // A new database has no releases yet, or not even their table.
      Effect.catchTags({
        Refusal: () => Effect.succeed(null),
        SqlError: () => Effect.succeed(null),
      }),
      Effect.map((live) =>
        HttpServerResponse.jsonUnsafe({
          version: bindings.PAKSHI_VERSION,
          accepts: acceptedFormats,
          live,
        }),
      ),
    ),
  ),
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

/** Makes the database fit a definition and stores it. The live release goes on as before. */
const prepare = HttpRouter.add(
  "POST",
  "/deploy/prepare",
  onlyDeployer(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const definition = yield* decodeDefinition(yield* request.json);
      yield* refuseHalfRestored;
      const simulation = {
        id: "simulation",
        migrations: [...simulationMigrations, ...simulatedEmailMigrations, ...pretendMigrations],
      };
      const all = bindings.SIMULATED ? [...modules, simulation] : modules;
      yield* migrate(all.map(({ id, migrations }) => ({ module: id, migrations })));
      yield* prepareModules(definition);
      return HttpServerResponse.jsonUnsafe({ release: yield* addRelease(definition) });
    }).pipe(Effect.catchTags({ Refusal: refused, MigrationFailed: refused })),
  ),
);

const activate = HttpRouter.add(
  "POST",
  "/deploy/activate",
  onlyDeployer(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { release } = yield* decodeRelease(yield* request.json);
      const makeLive = Effect.flatMap(whenLive.save, (jobs) => activateRelease(release, jobs));
      yield* calling({}, makeLive).pipe(
        Effect.updateService(Host, (host) => ({ ...host, release })),
      );
      return HttpServerResponse.jsonUnsafe({ live: release });
    }).pipe(Effect.catchTag("Refusal", refused)),
  ),
);

/**
 * Takes away what Pakshi made at other companies for this site, before the site is deleted. Another
 * activation makes it again.
 */
const disconnect = HttpRouter.add(
  "POST",
  "/deploy/disconnect",
  onlyDeployer(
    disconnectProviders.pipe(Effect.map((webhooks) => HttpServerResponse.jsonUnsafe({ webhooks }))),
  ),
);

/** A link with which somebody becomes the first owner, or gets back into their account. */
const owner = HttpRouter.add(
  "POST",
  "/deploy/owner",
  onlyDeployer(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { email } = yield* decodeEmail(yield* request.json);
      const { origin } = new URL((yield* HttpServerRequest.toWeb(request)).url);
      return HttpServerResponse.jsonUnsafe(yield* calling({}, linkForOwner(origin, email)));
    }).pipe(Effect.catchTag("Refusal", refused)),
  ),
);

/** A link with which somebody signs in on the site, before its emails can bring a code. */
const signIn = HttpRouter.add(
  "POST",
  "/deploy/sign-in",
  onlyDeployer(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { email } = yield* decodeEmail(yield* request.json);
      return HttpServerResponse.jsonUnsafe(yield* calling({}, linkForAccount(email)));
    }).pipe(Effect.catchTag("Refusal", refused)),
  ),
);

export const deployRoutes = Layer.mergeAll(status, prepare, activate, disconnect, owner, signIn);
