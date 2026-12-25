import { decodeInput } from "@repo/runtime/host";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { bindings } from "../bindings.ts";
import { backupRules, modules } from "../modules.ts";
import { onlyDeployer } from "./only-deployer.ts";

const { FILES, PAKSHI_VERSION } = bindings;

/** What the command line has to know about this version before it copies a database or fills one. */
const about = HttpRouter.add(
  "GET",
  "/deploy/backup",
  onlyDeployer(
    Effect.sync(() =>
      HttpServerResponse.jsonUnsafe({
        version: PAKSHI_VERSION,
        migrations: Object.fromEntries(
          modules.map(({ id, migrations }) => [id, migrations.length]),
        ),
        rules: backupRules,
      }),
    ),
    "backup",
    "restore",
  ),
);

const decodeKeys = decodeInput(Schema.Array(Schema.String));

/** Says which of these files the bucket has. */
const known = HttpRouter.add(
  "POST",
  "/deploy/files/known",
  onlyDeployer(
    Effect.gen(function* () {
      const keys = yield* decodeKeys(yield* (yield* HttpServerRequest.HttpServerRequest).json);
      const found = yield* Effect.forEach(
        keys,
        (key) =>
          Effect.map(
            Effect.promise(() => FILES.head(key)),
            (file) => (file ? [key] : []),
          ),
        { concurrency: 6 },
      );
      return HttpServerResponse.jsonUnsafe(found.flat());
    }),
    "restore",
  ),
);

const keyOf = Effect.map(
  HttpServerRequest.HttpServerRequest,
  ({ url }) => new URL(url, "https://runtime").searchParams.get("key") ?? "",
);

const read = HttpRouter.add(
  "GET",
  "/deploy/file",
  onlyDeployer(
    Effect.gen(function* () {
      const key = yield* keyOf;
      const file = yield* Effect.promise(() => FILES.get(key));
      if (!file) return HttpServerResponse.text("There is no such file.", { status: 410 });
      return HttpServerResponse.raw(file.body, {
        headers: { "Content-Length": String(file.size) },
      });
    }),
    "backup",
  ),
);

const write = HttpRouter.add(
  "PUT",
  "/deploy/file",
  onlyDeployer(
    Effect.gen(function* () {
      const key = yield* keyOf;
      const { body } = yield* HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest);
      yield* Effect.promise(() => FILES.put(key, body));
      return HttpServerResponse.jsonUnsafe({ key });
    }),
    "restore",
  ),
);

export const backupRoutes = Layer.mergeAll(about, known, read, write);
