import {
  type DeployerPurpose,
  findDeployer,
  hashDeployerKey,
  isKeyFor,
  versionHeaderName,
} from "@repo/definition";
import { Database } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { bindings } from "../bindings.ts";

const isDeployer = Effect.fnUntraced(function* (purposes: readonly DeployerPurpose[]) {
  const { headers } = yield* HttpServerRequest.HttpServerRequest;
  const wanted = headers[versionHeaderName.toLowerCase()];
  if (wanted !== undefined && wanted !== bindings.VERSION?.id) return false;
  const key = /^Bearer (.+)$/u.exec(headers["authorization"] ?? "")?.[1];
  if (key === undefined || !isKeyFor(key, purposes)) return false;
  const { sql } = yield* Database;
  const hash = yield* Effect.promise(() => hashDeployerKey(key));
  const found = yield* (
    sql
      .unsafe(findDeployer, [hash])
      // The table isn't there before the first deployment.
      .pipe(Effect.catchTag("SqlError", () => Effect.succeed([])))
  );
  return found.length > 0;
});

/**
 * For somebody who can write into the site's database, or who got a key for one of the `others` from
 * them. To anyone else the address doesn't exist.
 */
export const onlyDeployer = Effect.fnUntraced(function* <E, R>(
  handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
  ...others: readonly DeployerPurpose[]
) {
  return (yield* isDeployer(["everything", ...others]))
    ? yield* handler
    : HttpServerResponse.text("Not found", { status: 404 });
});
