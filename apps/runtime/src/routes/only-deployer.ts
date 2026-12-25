import {
  type DeployerPurpose,
  findDeployer,
  hashDeployerKey,
  isSignedKeyFor,
  versionHeaderName,
} from "@repo/definition";
import { AlsoFor, OnlyDeployer, OrderRefused } from "@repo/definition/deployment-api";
import { Database, Refusal } from "@repo/runtime";
import { describeIssue, MigrationFailed } from "@repo/runtime/host";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { HttpApiSchemaError } from "effect/http-api/HttpApiError";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";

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

/** Opens a call for a deployer's key, and says what is wrong with what somebody sent. */
export const onlyDeployer = Layer.effect(
  OnlyDeployer,
  Effect.gen(function* () {
    const database = yield* Database;
    return OnlyDeployer.of(
      Effect.fnUntraced(function* (call, { endpoint }) {
        const purposes = ["everything", ...Context.get(endpoint.annotations, AlsoFor)] as const;
        const isAllowed = yield* Effect.provideService(isDeployer(purposes), Database, database);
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
