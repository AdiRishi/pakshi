import { linkForAccount } from "@repo/accounts/runtime";
import { acceptedFormats, type SiteDefinition } from "@repo/definition";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import { simulatedEmailMigrations } from "@repo/email/runtime";
import { pretendMigrations } from "@repo/payments/pretend";
import { Refusal } from "@repo/runtime";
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

import { bindings, settingValues } from "../bindings.ts";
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

/** A simulated Runtime talks to nobody, so it needs no keys. */
const checkSettings = Effect.fnUntraced(function* (definition: SiteDefinition) {
  if (bindings.SIMULATED) return;
  const missing = modules
    .flatMap(({ settings }) => settings?.(definition) ?? [])
    .filter((name) => !settingValues[name]);
  if (missing.length)
    return yield* new Refusal({
      code: "invalid",
      message: `This site needs ${missing.length === 1 ? "a value" : "values"} that only you have. Set ${missing.length === 1 ? "it" : "them"}, and deploy again:`,
      fix: missing.map((name) => `\n  pakshi secret set ${name}`).join(""),
    });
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

/** Makes the database fit a definition and stores it. The live release goes on as before. */
const prepare = HttpRouter.add(
  "POST",
  "/deploy/prepare",
  onlyDeployer(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const definition = yield* decodeDefinition(yield* request.json);
      const simulation = {
        id: "simulation",
        migrations: [...simulationMigrations, ...simulatedEmailMigrations, ...pretendMigrations],
      };
      const all = bindings.SIMULATED ? [...modules, simulation] : modules;
      yield* migrate(all.map(({ id, migrations }) => ({ module: id, migrations })));
      yield* checkSettings(definition);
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

/** A link with which somebody becomes the first owner, or gets back into their account. */
const owner = HttpRouter.add(
  "POST",
  "/deploy/owner",
  onlyDeployer(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { email } = yield* decodeEmail(yield* request.json);
      const { origin } = new URL((yield* HttpServerRequest.toWeb(request)).url);
      return HttpServerResponse.jsonUnsafe(yield* linkForOwner(origin, email));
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

export const deployRoutes = Layer.mergeAll(status, prepare, activate, owner, signIn);
