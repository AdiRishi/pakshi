import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type * as Cloudflare from "@alchemy.run/cloudflare";
import { accountConfig } from "@repo/provision";
import * as Alchemy from "alchemy";
import * as Alchemist from "alchemy/Alchemist";
import type { Provider } from "alchemy/Provider";
import { State, type StateService } from "alchemy/State";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import { MinimumLogLevel } from "effect/References";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import { attempt, DeploymentError } from "./attempt.ts";
import type { Host, OpenHost } from "./host.ts";
import { openStore, stage } from "./store.ts";
import { checkTarget, type Target } from "./target.ts";

/** What a deployment created, for the commands that come after it. */
export const Output = Schema.Struct({
  staffToken: Schema.Redacted(Schema.NonEmptyString),
  runtime: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),
  databaseId: Schema.NonEmptyString,
  filesBucketName: Schema.NonEmptyString,
});
export type Output = typeof Output.Type;
const readOutput = Schema.decodeUnknownEffect(Schema.toType(Output));

/** A name that something else in the account already has. */
export const taken = (name: string, what: string) =>
  new DeploymentError({
    message: `The account already has ${what} for ${name}, but no record of its deployment. Choose another name. If the site was deployed before, restore its ${name}-deploy database.`,
  });

export type Resources<A> = Effect.Effect<
  A,
  DeploymentError,
  Cloudflare.Providers | Provider<Alchemy.Random> | Alchemy.Stack
>;

/** The resources of one site, as its deployment record knows them. */
function siteStack(
  { accountId, name }: Target,
  { providers, local }: Pick<Host, "providers" | "local">,
  state: StateService,
) {
  const stack = <A>(resources: Resources<A>) =>
    Alchemy.Stack(
      name,
      {
        providers,
        state: Layer.succeed(State, Effect.succeed(state)),
        secrets: [Alchemy.Secrets.ProcessEnv(), accountConfig(accountId)],
      },
      resources.pipe(Effect.orDie),
    );
  const options = { stage, dev: local !== undefined };

  const plan = Effect.fnUntraced(function* <A>(
    resources: Resources<A>,
    include?: readonly string[],
  ) {
    const plan = yield* Alchemist.plan({
      ...options,
      operation: "deploy",
      stack: stack(resources),
      ...(include && { include }),
    });
    // Cloudflare's database, bucket and queue names carry no owner, so Alchemy would take over any match.
    if (plan.summary.adopted > 0) return yield* taken(name, "a database, bucket or queue");
    return plan;
  });

  return {
    /** What a deployment has created so far. */
    created: state.list({ stack: name, stage }),
    /** Has the next deployment create a resource again that somebody deleted. Returns what undoes it. */
    forget: Effect.fnUntraced(function* (fqn: string) {
      const resource = { stack: name, stage, fqn };
      const value = yield* state.get(resource);
      yield* state.delete(resource);
      return value ? Effect.asVoid(state.set({ ...resource, value })) : Effect.void;
    }),
    /** Fails if something else in the account already uses one of the names. */
    check: <A>(resources: Resources<A>) => Effect.asVoid(plan(resources)),
    apply: Effect.fnUntraced(function* <A>(resources: Resources<A>, include?: readonly string[]) {
      yield* Alchemist.apply(yield* plan(resources, include)).pipe(
        // The plan found the name free, so this is ours. Cloudflare's answer to creating it was lost.
        Effect.mapError((error) =>
          Predicate.isTagged(error, "DatabaseAlreadyExists")
            ? new DeploymentError({
                message: `Cloudflare created the database of ${name}, but its answer got lost. Run the command again.`,
                cause: error,
              })
            : error,
        ),
      );
    }),
    destroy: Effect.gen(function* () {
      yield* Alchemist.apply(
        yield* Alchemist.plan({ ...options, operation: "destroy", stack: stack(Effect.void) }),
      );
    }),
  };
}
export type Stack = ReturnType<typeof siteStack>;

/** Opens a site's deployment record and keeps other deployments out until the scope closes. */
export const openSession = Effect.fnUntraced(function* <H extends Host>(
  target: Target,
  openHost: OpenHost<H>,
  mode: "create" | "existing",
) {
  const { name } = target;
  yield* attempt(async () => checkTarget(target));
  const host = yield* attempt(() => openHost(target));
  const query = yield* attempt(() => host.openDatabase(mode === "create"));
  if (!query) return yield* new DeploymentError({ message: `No deployed site named ${name}.` });
  const { state, hold, history } = yield* openStore(name, query, mode, host.encryption);
  const directory = yield* Effect.acquireRelease(
    attempt(() => mkdtemp(join(tmpdir(), "pakshi-release-"))),
    // A Worker on this machine serves its files from here.
    (path) =>
      host.local ? Effect.void : Effect.promise(() => rm(path, { recursive: true, force: true })),
  );
  return {
    host,
    history,
    /** Fails once another deployment has taken over. */
    hold,
    directory,
    stack: siteStack(target, host, state),
    /** What the last completed deployment created. */
    output: state
      .getOutput({ stack: name, stage })
      .pipe(Effect.flatMap((output) => (output ? readOutput(output) : Effect.undefined))),
    /** Alchemy saves this itself, except when it can't delete something. */
    saveOutput: (value: Output) => state.setOutput({ stack: name, stage, value }),
  };
});

export function run<A, E>(effect: Effect.Effect<A, E, Alchemist.Services | Scope.Scope>) {
  return effect.pipe(
    Effect.scoped,
    Effect.provide(Alchemist.layer()),
    Effect.provideService(Alchemy.AlchemyContext, {
      dotAlchemy: resolve(".pakshi/alchemy"),
      adopt: false,
      dev: false,
    }),
    Effect.provideService(MinimumLogLevel, "Warning"),
    Effect.runPromise,
  );
}
