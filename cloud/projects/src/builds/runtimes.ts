import { type RuntimeBuild, runtimeCompatibility } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { listObjects, readObject, writeObject } from "../account/bucket.ts";

const Asset = Schema.Struct({ path: Schema.String, hash: Schema.String, size: Schema.Int });

/** What each deployment has to know. */
const About = Schema.fromJsonString(
  Schema.Struct({
    accepts: Schema.Struct({ oldest: Schema.Int, newest: Schema.Int }),
    compatibility: Schema.Struct({ date: Schema.String, flags: Schema.Array(Schema.String) }),
    studio: Schema.Array(Asset),
  }),
);
/**
 * The code and Studio. They are one object, because each deployment of a Runtime reads all of it,
 * and Studio alone has almost two hundred files.
 */
const Files = Schema.fromJsonString(
  Schema.Struct({
    /** The one file that is this version of the Runtime. */
    code: Schema.Uint8ArrayFromBase64,
    studio: Schema.Array(Schema.Struct({ ...Asset.fields, bytes: Schema.Uint8ArrayFromBase64 })),
  }),
);
const folder = "runtimes/";
const filesEnding = ".files.json";
const aboutEnding = ".json";
const keysOf = (version: string) => ({
  about: folder + version + aboutEnding,
  files: folder + version + filesEnding,
});

const write = Effect.fnUntraced(function* <A>(
  key: string,
  schema: Schema.Codec<A, string>,
  value: A,
) {
  const text = yield* Effect.orDie(Schema.encodeEffect(schema)(value));
  yield* writeObject(key, new TextEncoder().encode(text));
});

/** `null` if the bucket doesn't have it. */
const read = Effect.fnUntraced(function* <A>(key: string, schema: Schema.Codec<A, string>) {
  const found = yield* readObject(key);
  if (!found) return null;
  return yield* Effect.orDie(Schema.decodeEffect(schema)(new TextDecoder().decode(found.bytes)));
});

/** Makes a version of Pakshi's Runtime available to all projects. None gets it by this. */
export const publishRuntime = Effect.fn("publishRuntime")(function* ({
  version,
  accepts,
  module,
  studio,
}: RuntimeBuild) {
  const keys = keysOf(version);
  yield* write(keys.files, Files, {
    code: Buffer.from(module.content_base64, "base64"),
    studio,
  });
  // Last, because it says that the version is there.
  yield* write(keys.about, About, { accepts, compatibility: runtimeCompatibility, studio });
});

/** All versions that `publishRuntime` has stored, in no order. */
export const listRuntimes = Effect.fn("listRuntimes")(function* () {
  const stored = yield* listObjects(folder);
  return stored.flatMap(({ key, writtenAt }) =>
    key.endsWith(filesEnding)
      ? []
      : [{ version: key.slice(0, -aboutEnding.length), publishedAt: new Date(writtenAt) }],
  );
});

/** A version that `publishRuntime` has stored, or `null`. */
export const findRuntime = Effect.fn("findRuntime")(function* (version: string) {
  const keys = keysOf(version);
  const about = yield* read(keys.about, About);
  if (!about) return null;
  return {
    version,
    ...about,
    readFiles: read(keys.files, Files).pipe(
      Effect.flatMap((files) => Effect.fromNullishOr(files)),
      Effect.orDie,
    ),
  };
});
export type StoredRuntime = NonNullable<Effect.Success<ReturnType<typeof findRuntime>>>;

export const readRuntime = Effect.fn("readRuntime")(function* (version: string) {
  const found = yield* findRuntime(version);
  // The operator chooses the version, so this is a mistake of ours.
  if (!found) return yield* Effect.die(new Error(`There is no Runtime ${version}.`));
  return found;
});

/** The formats of a build with which a version works. */
export const findFormats = Effect.fn("findFormats")(function* (version: string) {
  const { accepts } = yield* readRuntime(version);
  return accepts;
});
