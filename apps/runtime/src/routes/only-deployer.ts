import { AlsoFor, OnlyDeployer, OrderRefused } from "@repo/definition/deployment-api";
import {
  type DeployerPurpose,
  deployerFileOf,
  isSignedKeyFor,
  versionHeaderName,
} from "@repo/definition/hosting";
import { describeIssue } from "@repo/definition/schema";
import { MigrationFailed } from "@repo/module/host";
import { Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { HttpApiSchemaError } from "effect/http-api/HttpApiError";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";

import { Bindings, Versions } from "../bindings.ts";

/** A command has left a file for its key in the site's bucket, where only the owner's account writes. */
const isKnown = Effect.fnUntraced(function* (key: string) {
  const now = yield* Clock.currentTimeMillis;
  const { FILES } = yield* Bindings;
  const file = yield* Effect.promise(() => deployerFileOf(key, now));
  if (file === null) return false;
  return (yield* Effect.tryPromise(() => FILES.head(file))) !== null;
});

const isSigned = Effect.fnUntraced(function* (key: string, purposes: readonly DeployerPurpose[]) {
  const now = yield* Clock.currentTimeMillis;
  const { PAKSHI_KEY: secret } = yield* Bindings;
  return yield* Effect.promise(() => isSignedKeyFor(key, purposes, { secret, now }));
});

const isDeployer = Effect.fnUntraced(function* (purposes: readonly DeployerPurpose[]) {
  const { headers } = yield* HttpServerRequest.HttpServerRequest;
  const bindings = yield* Bindings;
  const wanted = headers[versionHeaderName.toLowerCase()];
  if (wanted !== undefined && wanted !== (yield* Versions).own) return false;
  const key = /^Bearer (.+)$/u.exec(headers["authorization"] ?? "")?.[1];
  if (key === undefined) return false;
  // Only Pakshi Cloud binds a candidate.
  return yield* bindings.CANDIDATE ? isSigned(key, purposes) : isKnown(key);
});

/** Opens a call for a deployer's key, and says what is wrong with what somebody sent. */
export const onlyDeployer = Layer.effect(
  OnlyDeployer,
  Effect.gen(function* () {
    const services = yield* Effect.context<Bindings | Versions>();
    return OnlyDeployer.of(
      Effect.fnUntraced(function* (call, { endpoint }) {
        const purposes = ["everything", ...Context.get(endpoint.annotations, AlsoFor)] as const;
        const isAllowed = yield* isDeployer(purposes).pipe(
          Effect.provideContext(services),
          Effect.tapError((error) => Effect.logError("Nobody knows whose key this is", error)),
          Effect.orElseSucceed(() => null),
        );
        // A command asks again after this. It isn't the key's fault.
        if (isAllowed === null)
          return HttpServerResponse.text("The bucket didn't answer.", { status: 503 });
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
