import { AlsoFor, OnlyDeployer, OrderRefused } from "@repo/definition/deployment-api";
import {
  type DeployerPurpose,
  findDeployer,
  hashDeployerKey,
  isSignedKeyFor,
  versionHeaderName,
} from "@repo/definition/hosting";
import { describeIssue } from "@repo/definition/schema";
import { MigrationFailed } from "@repo/module/host";
import { Database, Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { HttpApiSchemaError } from "effect/http-api/HttpApiError";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";

import { bindings } from "../bindings.ts";
import { hasTable } from "../has-table.ts";

const isKnown = Effect.fnUntraced(function* (key: string) {
  if (!(yield* hasTable("pakshi_deployers"))) return false;
  const { sql } = yield* Database;
  const hash = yield* Effect.promise(() => hashDeployerKey(key));
  return (yield* sql.unsafe(findDeployer, [hash])).length > 0;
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

/** Opens a call for a deployer's key, and says what is wrong with what somebody sent. */
export const onlyDeployer = Layer.effect(
  OnlyDeployer,
  Effect.gen(function* () {
    const database = yield* Database;
    return OnlyDeployer.of(
      Effect.fnUntraced(function* (call, { endpoint }) {
        const purposes = ["everything", ...Context.get(endpoint.annotations, AlsoFor)] as const;
        const isAllowed = yield* isDeployer(purposes).pipe(
          Effect.provideService(Database, database),
          Effect.tapError((error) => Effect.logError("Nobody knows whose key this is", error)),
          Effect.orElseSucceed(() => null),
        );
        // A command asks again after this. It isn't the key's fault.
        if (isAllowed === null)
          return HttpServerResponse.text("The database didn't answer.", { status: 503 });
        if (!isAllowed) return HttpServerResponse.text("Not found", { status: 404 });
        return yield* Effect.mapError(call, (error) =>
          HttpApiSchemaError.is(error) && error.kind === "Payload"
            ? new OrderRefused({ refused: describeIssue(error.cause.issue) })
            : error,
        );
      }),
    );
  }),
);

/** Tells the deployer about a refusal. Anything else that fails is for the log. */
export const orRefuse = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.catch(work, (error) => {
    if (error instanceof Refusal) {
      const { message, fix } = error;
      return Effect.fail(
        new OrderRefused({ refused: fix === undefined ? message : `${message} ${fix}` }),
      );
    }
    if (error instanceof MigrationFailed)
      return Effect.fail(new OrderRefused({ refused: error.message }));
    return Effect.die(error);
  });
