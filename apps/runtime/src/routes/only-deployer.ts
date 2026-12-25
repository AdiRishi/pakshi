import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { bindings } from "../bindings.ts";
import { hasBearer } from "../secrets.ts";

/** To anyone else these addresses don't exist. */
export const onlyDeployer = <E, R>(
  handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) =>
  Effect.gen(function* () {
    const { headers } = yield* HttpServerRequest.HttpServerRequest;
    const allowed = yield* Effect.promise(() =>
      hasBearer(headers["authorization"], bindings.DEPLOY_TOKEN),
    );
    return allowed ? yield* handler : HttpServerResponse.text("Not found", { status: 404 });
  });
