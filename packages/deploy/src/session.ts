import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type * as Cloudflare from "@alchemy.run/cloudflare";
import { accountConfig } from "@repo/provision";
import * as Alchemy from "alchemy";
import * as Alchemist from "alchemy/Alchemist";
import type { Provider } from "alchemy/Provider";
import { State } from "alchemy/State";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MinimumLogLevel } from "effect/References";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import { attempt, DeploymentError } from "./attempt.ts";
import type { Host, OpenHost } from "./host.ts";
import { openStore, stage } from "./store.ts";
import { checkTarget, runtimeName, type Target } from "./target.ts";

const Output = Schema.Struct({
  staffToken: Schema.Redacted(Schema.NonEmptyString),
  runtimeVersion: Schema.optionalKey(Schema.UndefinedOr(Schema.String)),
  databaseId: Schema.NonEmptyString,
  filesBucketName: Schema.NonEmptyString,
});
const readOutput = Schema.decodeUnknownEffect(Schema.toType(Output));

const taken = (name: string, what: string) =>
  new DeploymentError({
    message: `The account already has ${what} for ${name}, but no record of its deployment. Choose another name. If the site was deployed before, restore its ${name}-deploy database.`,
  });

type Resources<A> = Effect.Effect<
  A,
  DeploymentError,
  Cloudflare.Providers | Provider<Alchemy.Random> | Alchemy.Stack
>;

/** Opens a site's deployment record and keeps other deployments out until the scope closes. */
export const openSession = Effect.fnUntraced(function* <H extends Host>(
  target: Target,
  openHost: OpenHost<H>,
  mode: "create" | "existing",
) {
  const { accountId, name } = target;
  yield* attempt(async () => checkTarget(target));
  const host = yield* attempt(() => openHost(target));
  const query = yield* attempt(() => host.openDatabase(mode === "create"));
  if (!query) return yield* new DeploymentError({ message: `No deployed site named ${name}.` });
  const { state, hold, history } = yield* openStore(name, query, mode);
  const directory = yield* Effect.acquireRelease(
    attempt(() => mkdtemp(join(tmpdir(), "pakshi-release-"))),
    // A Worker on this machine serves its files from here.
    (path) =>
      host.local ? Effect.void : Effect.promise(() => rm(path, { recursive: true, force: true })),
  );

  const stack = <A>(resources: Resources<A>) =>
    Alchemy.Stack(
      name,
      {
        providers: host.providers,
        state: Layer.succeed(State, Effect.succeed(state)),
        secrets: [Alchemy.Secrets.ProcessEnv(), accountConfig(accountId)],
      },
      resources.pipe(Effect.orDie),
    );
  const options = { stage, dev: host.local !== undefined };

  const created = state.list({ stack: name, stage });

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
    host,
    history,
    /** Fails once another deployment has taken over. */
    hold,
    directory,
    /** What the last completed deployment created. */
    output: state
      .getOutput({ stack: name, stage })
      .pipe(Effect.flatMap((output) => (output ? readOutput(output) : Effect.undefined))),
    /** The resources that a deployment has created so far. */
    created,
    /** Fails if something else in the account already uses one of the names. */
    checkNames: Effect.fnUntraced(function* <A>(resources: Resources<A>) {
      const mine = yield* created;
      for (const [id, worker] of [
        ["Site", name],
        ["Runtime", runtimeName(name)],
      ] as const)
        if (!mine.includes(id) && (yield* attempt(() => host.workerExists(worker))))
          return yield* taken(name, "a Worker");
      yield* plan(resources);
    }),
    apply: Effect.fnUntraced(function* <A>(resources: Resources<A>, include?: readonly string[]) {
      yield* Alchemist.apply(yield* plan(resources, include));
    }),
    destroy: Effect.gen(function* () {
      yield* Alchemist.apply(
        yield* Alchemist.plan({ ...options, operation: "destroy", stack: stack(Effect.void) }),
      );
    }),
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
