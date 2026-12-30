import { CloudflareEnvironment } from "@alchemy.run/cloudflare/CloudflareEnvironmentService";
import { type CloudflareOpContext, Retry } from "@distilled.cloud/cloudflare";
import { apiTokenCredentials, Credentials } from "@distilled.cloud/cloudflare/Credentials";
import { apply, DestroyError } from "alchemy/Apply";
import * as Output from "alchemy/Output";
import * as Plan from "alchemy/Plan";
import type { Provider } from "alchemy/Provider";
import type { ResourceLike } from "alchemy/Resource";
import { Stack } from "alchemy/Stack";
import { Stage } from "alchemy/Stage";
import { inMemoryState } from "alchemy/State/InMemoryState";
import { State } from "alchemy/State/State";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import { isHttpClientError } from "effect/http/HttpClientError";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as References from "effect/References";

import { Account } from "./account.ts";
import { Cloudflare, type Permission } from "./client.ts";
import {
  type CloudflareFailure,
  CloudflareError,
  PermissionMissing,
  SignInNeeded,
} from "./errors.ts";

interface Operation<R extends ResourceLike> {
  readonly doing: string;
  readonly permission: Permission;
  readonly resource: Effect.Effect<R, never, Provider<R>>;
  readonly provider: Layer.Layer<
    Provider<R>,
    never,
    Account | Cloudflare | CloudflareEnvironment | CloudflareOpContext
  >;
}

const failure = (doing: string, cause: Cause.Cause<unknown>): CloudflareFailure => {
  const failed = Cause.squash(cause);
  if (failed instanceof DestroyError && failed.failures[0])
    return failure(doing, failed.failures[0].cause);
  const error =
    Predicate.isTagged(failed, "SdkError") && failed instanceof Error ? failed.cause : failed;
  if (
    error instanceof CloudflareError ||
    error instanceof PermissionMissing ||
    error instanceof SignInNeeded
  )
    return error;
  return new CloudflareError({
    doing,
    status: isHttpClientError(error) ? 0 : 409,
    codes: [],
    detail: error instanceof Error ? error.message : "Alchemy couldn't apply the change.",
  });
};

const change = Effect.fn("changeResource")(
  function* <R extends ResourceLike, A>(
    operation: Operation<R>,
    run: (
      plan: Plan.Plan<Output.ResourceExpr<R["Attributes"]>>,
      stack: Stack["Service"],
    ) => Effect.Effect<A, Error, State | Stack | Stage>,
  ) {
    const account = yield* Account;
    const api = yield* Cloudflare;
    const { token, client } = api.provider(operation);
    const services = Layer.mergeAll(
      Layer.succeed(Account, account),
      Layer.succeed(Cloudflare, api),
      Layer.succeed(HttpClient.HttpClient, client),
      Layer.succeed(
        Credentials,
        Effect.map(token, (apiToken) => apiTokenCredentials({ apiToken })),
      ),
      Layer.succeed(
        CloudflareEnvironment,
        Effect.map(token, (apiToken) => ({
          type: "apiToken" as const,
          accountId: account.id,
          apiToken,
          source: { type: "env" as const },
        })),
      ),
    );
    const providers = operation.provider.pipe(Layer.provideMerge(services));
    const declaration = Effect.map(
      operation.resource,
      (resource): Output.ResourceExpr<R["Attributes"]> => Output.of(resource),
    );
    const stack = yield* Stack("Pakshi", { state: inMemoryState(), providers }, declaration);
    return yield* Plan.make(stack).pipe(
      Effect.flatMap((plan) => run(plan, stack)),
      Effect.provideContext(stack.services),
    );
  },
  Effect.scoped,
  Retry.none,
  Effect.provideService(Stage, "site"),
  // Alchemy reports every plan step even at a quiet log level. The CLI reports its own progress.
  Effect.provideService(References.CurrentLoggers, new Set()),
  (effect, { doing }) =>
    Effect.catchCause(effect, (cause) =>
      Cause.hasInterrupts(cause) ? Effect.interrupt : Effect.fail(failure(doing, cause)),
    ),
);

/** Create a missing resource. Applying an adoption would also reset existing settings. */
export const provision = <R extends ResourceLike>(operation: Operation<R>) =>
  change(operation, (plan) => {
    const { FQN: fqn } = plan.output.src;
    const node = plan.resources[fqn];
    if (node?.action === "adopted") return Output.evaluate(plan.output, { [fqn]: node.state.attr });
    return apply(plan);
  });

/** Seed the destroy plan with only the resource that passed the provider's ownership check. */
export const removeResource = <R extends ResourceLike>(operation: Operation<R>) =>
  change(
    operation,
    Effect.fnUntraced(function* (plan, stack) {
      const { FQN: fqn } = plan.output.src;
      const node = plan.resources[fqn];
      if (node?.action !== "adopted") return;
      const state = yield* yield* State;
      yield* state.set({ stack: stack.name, stage: stack.stage, fqn, value: node.state });
      yield* apply(yield* Plan.destroy(stack));
    }),
  );
