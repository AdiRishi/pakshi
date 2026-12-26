import { AlsoFor, OnlyDeployer, OrderRefused } from "@repo/definition/deployment-api";
import {
  commandVersion,
  commandVersionHeader,
  type DeployerPurpose,
  deployerFileOf,
  restoredTable,
  restoringTable,
  versionHeaderName,
} from "@repo/definition/hosting";
import { describeIssue } from "@repo/definition/schema";
import { MigrationFailed } from "@repo/module/host";
import { log, Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { HttpApiSchemaError } from "effect/http-api/HttpApiError";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";

import { Bindings, SiteObject, Versions } from "../bindings.ts";

/** Whoever made the key has left a file for it, where nobody else can write. */
const isKnown = Effect.fnUntraced(function* (key: string, purposes: readonly DeployerPurpose[]) {
  const now = yield* Clock.currentTimeMillis;
  const { FILES, DEPLOYERS = FILES } = yield* Bindings;
  const file = yield* Effect.promise(() => deployerFileOf(key, purposes, now));
  if (file === null) return false;
  return (yield* Effect.tryPromise(() => DEPLOYERS.head(file))) !== null;
});

const isDeployer = Effect.fnUntraced(function* (purposes: readonly DeployerPurpose[]) {
  const { headers } = yield* HttpServerRequest.HttpServerRequest;
  const wanted = headers[versionHeaderName.toLowerCase()];
  if (wanted !== undefined && wanted !== (yield* Versions).own) return false;
  const key = /^Bearer (.+)$/u.exec(headers["authorization"] ?? "")?.[1];
  if (key === undefined) return false;
  return yield* isKnown(key, purposes);
});

/**
 * A key for a restore works for some minutes, and it can write anything into a site. So it ends
 * with the restore: once the site has tables, it only opens one that is being restored.
 */
const refuseAfterRestore = Effect.gen(function* () {
  const { headers } = yield* HttpServerRequest.HttpServerRequest;
  if (!headers["authorization"]?.startsWith("Bearer restore.")) return;
  const { storage } = yield* SiteObject;
  const names = ["pakshi_releases", restoringTable, restoredTable];
  const found = storage.sql
    .exec("SELECT name FROM sqlite_schema WHERE name IN (?, ?, ?)", ...names)
    .toArray();
  if (found.length === 0 || found.some(({ name }) => name !== "pakshi_releases")) return;
  return yield* new OrderRefused({
    refused: "No restore into this site is under way, so this key can't open it.",
  });
});

/** The dev server and the tests don't say theirs, because they come with this Runtime. */
const refuseOlderCommand = Effect.gen(function* () {
  const { headers } = yield* HttpServerRequest.HttpServerRequest;
  const theirs = headers[commandVersionHeader];
  if (theirs === undefined || Number(theirs) >= commandVersion) return;
  return yield* new OrderRefused({
    refused:
      "This version of `@pakshi/cli` is too old for the site. Update it and run the command again.",
  });
});

/** Opens a call for a deployer's key, and says what is wrong with what somebody sent. */
export const onlyDeployer = Layer.effect(
  OnlyDeployer,
  Effect.gen(function* () {
    const services = yield* Effect.context<Bindings | Versions | SiteObject>();
    return OnlyDeployer.of(
      Effect.fnUntraced(function* (call, { endpoint }) {
        const purposes = ["everything", ...Context.get(endpoint.annotations, AlsoFor)] as const;
        const isAllowed = yield* isDeployer(purposes).pipe(
          Effect.provideContext(services),
          Effect.tapError((error) => log.error("Nobody knows whose key this is", error)),
          Effect.orElseSucceed(() => null),
        );
        // A command asks again after this. It isn't the key's fault.
        if (isAllowed === null)
          return HttpServerResponse.text("The bucket didn't answer.", { status: 503 });
        if (!isAllowed) return HttpServerResponse.text("Not found", { status: 404 });
        yield* refuseOlderCommand;
        yield* Effect.provideContext(refuseAfterRestore, services);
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
