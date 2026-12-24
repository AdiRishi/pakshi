import { fileURLToPath } from "node:url";

import * as Alchemy from "alchemy";
import * as Alchemist from "alchemy/Alchemist";
import { AuthProvidersLive } from "alchemy/Auth/Registry";
import { State } from "alchemy/State";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MinimumLogLevel } from "effect/References";
import * as Schema from "effect/Schema";

import { stackName, state } from "./state.ts";

const secret = Schema.Redacted(Schema.NonEmptyString);

/** What the stack created, for the commands that deploy projects to it. */
export const Installation = Schema.Struct({
  accountId: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
  address: Schema.NonEmptyString,
  url: Schema.NonEmptyString,
  operatorToken: secret,
  projectKey: secret,
  releases: Schema.NonEmptyString,
  workflowCode: Schema.NonEmptyString,
  sites: Schema.NonEmptyString,
  runtimes: Schema.NonEmptyString,
  gateway: Schema.NonEmptyString,
  workflowHost: Schema.NonEmptyString,
  dispatcher: Schema.NonEmptyString,
  background: Schema.Struct({ worker: Schema.NonEmptyString, url: Schema.NonEmptyString }),
});
export type Installation = typeof Installation.Type;

const decode = Schema.decodeUnknownEffect(Schema.toType(Installation));

export function readInstallation(stage: string) {
  return Effect.gen(function* () {
    const store = yield* yield* State;
    const output = yield* store.getOutput({ stack: stackName, stage });
    if (output === undefined)
      return yield* Effect.die(new Error(`Pakshi Cloud isn't installed as ${stage} yet.`));
    return yield* decode(output);
  }).pipe(
    Effect.provide(state.pipe(Layer.provide(AuthProvidersLive))),
    Effect.provideService(Alchemy.Stage, stage),
    Effect.provide(Alchemist.layer()),
    Effect.provideService(Alchemy.AlchemyContext, {
      dotAlchemy: fileURLToPath(new URL("../.alchemy", import.meta.url)),
      adopt: false,
      dev: false,
    }),
    Effect.provideService(MinimumLogLevel, "Warning"),
    Effect.scoped,
    Effect.runPromise,
  );
}
