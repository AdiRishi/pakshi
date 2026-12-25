import type { SiteDefinition } from "@repo/definition";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import type { Refusal } from "@repo/runtime";
import {
  activateRelease,
  addRelease,
  decodeInput,
  findRelease,
  migrate,
  type MigrationFailed,
} from "@repo/runtime/host";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { bindings } from "../bindings.ts";
import { modules } from "../modules.ts";
import { simulationMigrations } from "../simulation/queue.ts";
import { onlyDeployer } from "./only-deployer.ts";

const decodeDefinition = decodeInput(SiteDefinitionSchema);
const decodeRelease = decodeInput(Schema.Struct({ release: Schema.Int }));

const prepareModules = (definition: SiteDefinition) =>
  Effect.forEach(modules, ({ prepare: fit }) => fit?.(definition) ?? Effect.void, {
    discard: true,
  });

const refused = ({ message }: Refusal | MigrationFailed) =>
  Effect.succeed(HttpServerResponse.jsonUnsafe({ refused: message }, { status: 422 }));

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
        HttpServerResponse.jsonUnsafe({ version: bindings.PAKSHI_VERSION, live }),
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
      const simulation = { id: "simulation", migrations: simulationMigrations };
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
      yield* activateRelease(release);
      return HttpServerResponse.jsonUnsafe({ live: release });
    }).pipe(Effect.catchTag("Refusal", refused)),
  ),
);

export const deployRoutes = Layer.mergeAll(status, prepare, activate);
