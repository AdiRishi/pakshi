import {
  type DeployerPurpose,
  findDeployer,
  hashDeployerKey,
  isSignedKeyFor,
  versionHeaderName,
} from "@repo/definition";
import { Database } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { bindings } from "../bindings.ts";

const isKnown = Effect.fnUntraced(function* (key: string) {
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

const isSigned = Effect.fnUntraced(function* (key: string, purposes: readonly DeployerPurpose[]) {
  const now = yield* Clock.currentTimeMillis;
  return yield* Effect.promise(() =>
    isSignedKeyFor(key, purposes, { secret: bindings.PAKSHI_KEY, now }),
  );
});

const isDeployer = Effect.fnUntraced(function* (purposes: readonly DeployerPurpose[]) {
  const { headers } = yield* HttpServerRequest.HttpServerRequest;
  const wanted = headers[versionHeaderName.toLowerCase()];
  if (wanted !== undefined && wanted !== bindings.VERSION?.id) return false;
  const key = /^Bearer (.+)$/u.exec(headers["authorization"] ?? "")?.[1];
  if (key === undefined) return false;
  // Only Pakshi Cloud binds a candidate.
  return yield* bindings.CANDIDATE ? isSigned(key, purposes) : isKnown(key);
});

/**
 * For a deployment, and on Pakshi Cloud for a command with a key for one of the `others`. To anyone
 * else the address doesn't exist.
 */
export const onlyDeployer = Effect.fnUntraced(function* <E, R>(
  handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
  ...others: readonly DeployerPurpose[]
) {
  return (yield* isDeployer(["everything", ...others]))
    ? yield* handler
    : HttpServerResponse.text("Not found", { status: 404 });
});
