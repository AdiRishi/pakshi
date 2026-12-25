import { DeploymentApi } from "@repo/definition/deployment-api";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { bindings } from "../bindings.ts";
import { backupRules, modules } from "../modules.ts";

const { FILES, PAKSHI_VERSION } = bindings;

const about = {
  version: PAKSHI_VERSION,
  migrations: Object.fromEntries(modules.map(({ id, migrations }) => [id, migrations.length])),
  rules: backupRules,
};

const findKnown = (keys: readonly string[]) =>
  Effect.forEach(
    keys,
    (key) =>
      Effect.map(
        Effect.promise(() => FILES.head(key)),
        (file) => (file ? [key] : []),
      ),
    { concurrency: 6 },
  ).pipe(Effect.map((found) => found.flat()));

const read = Effect.fnUntraced(function* (key: string) {
  const file = yield* Effect.promise(() => FILES.get(key));
  if (!file) return HttpServerResponse.text("There is no such file.", { status: 410 });
  return HttpServerResponse.raw(file.body, { headers: { "Content-Length": String(file.size) } });
});

const write = Effect.fnUntraced(function* (
  key: string,
  request: HttpServerRequest.HttpServerRequest,
) {
  const { body } = yield* Effect.orDie(HttpServerRequest.toWeb(request));
  yield* Effect.promise(() => FILES.put(key, body));
  return { key };
});

export const backupCalls = HttpApiBuilder.group(DeploymentApi, "backup", (calls) =>
  calls
    .handle("about", () => Effect.succeed(about))
    .handle("knownFiles", ({ payload }) => findKnown(payload))
    .handle("readFile", ({ query }) => read(query.key))
    .handle("writeFile", ({ query, request }) => write(query.key, request)),
);
