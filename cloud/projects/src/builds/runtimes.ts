import { type RuntimeBuild, runtimeCompatibility } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { readObject, writeObject } from "../account/objects.ts";

const About = Schema.fromJsonString(
  Schema.Struct({
    accepts: Schema.Struct({ oldest: Schema.Int, newest: Schema.Int }),
    compatibility: Schema.Struct({ date: Schema.String, flags: Schema.Array(Schema.String) }),
  }),
);
const keysOf = (version: string) => ({
  about: `runtimes/${version}.json`,
  code: `runtimes/${version}.js`,
});

/** Makes a version of Pakshi's Runtime available to all projects. None gets it by this. */
export const publishRuntime = Effect.fn("publishRuntime")(function* (
  { version, accepts }: Pick<RuntimeBuild, "version" | "accepts">,
  code: Uint8Array,
) {
  const keys = keysOf(version);
  yield* writeObject(keys.code, code);
  const about = yield* Effect.orDie(
    Schema.encodeEffect(About)({ accepts, compatibility: runtimeCompatibility }),
  );
  yield* writeObject(keys.about, new TextEncoder().encode(about));
});

export const readRuntime = Effect.fn("readRuntime")(function* (version: string) {
  const keys = keysOf(version);
  const about = yield* readObject(keys.about);
  // The operator chooses the version, so this is a mistake of ours.
  if (!about) return yield* Effect.die(new Error(`There is no Runtime ${version}.`));
  return {
    version,
    ...(yield* Effect.orDie(Schema.decodeEffect(About)(new TextDecoder().decode(about)))),
    readCode: readObject(keys.code).pipe(
      Effect.flatMap((code) => Effect.fromNullishOr(code)),
      Effect.orDie,
    ),
  };
});
export type StoredRuntime = Effect.Success<ReturnType<typeof readRuntime>>;
