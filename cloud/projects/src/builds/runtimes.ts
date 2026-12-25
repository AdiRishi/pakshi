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
    main: Schema.String,
    studio: Schema.Array(Asset),
  }),
);
/**
 * The code and Studio. They are one object, because each deployment of a Runtime reads all of it,
 * and Studio alone has almost two hundred files.
 */
const Files = Schema.fromJsonString(
  Schema.Struct({
    modules: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        type: Schema.String,
        bytes: Schema.Uint8ArrayFromBase64,
      }),
    ),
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
  main,
  modules,
  studio,
}: RuntimeBuild) {
  const keys = keysOf(version);
  yield* write(keys.files, Files, {
    modules: modules.map(({ name, content_type: type, content_base64 }) => ({
      name,
      type,
      bytes: Buffer.from(content_base64, "base64"),
    })),
    studio,
  });
  // Last, because it says that the version is there.
  yield* write(keys.about, About, { accepts, compatibility: runtimeCompatibility, main, studio });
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

export const readRuntime = Effect.fn("readRuntime")(function* (version: string) {
  const keys = keysOf(version);
  const about = yield* read(keys.about, About);
  // The operator chooses the version, so this is a mistake of ours.
  if (!about) return yield* Effect.die(new Error(`There is no Runtime ${version}.`));
  return {
    version,
    ...about,
    readFiles: read(keys.files, Files).pipe(
      Effect.flatMap((files) => Effect.fromNullishOr(files)),
      Effect.orDie,
    ),
  };
});
export type StoredRuntime = Effect.Success<ReturnType<typeof readRuntime>>;

/** The formats of a build with which a version works. */
export const findFormats = Effect.fn("findFormats")(function* (version: string) {
  const { accepts } = yield* readRuntime(version);
  return accepts;
});

/** The files of Studio that a version has, or none if nobody knows that version any more. */
export const listStudio = (version: string) =>
  Effect.map(read(keysOf(version).about, About), (about) => about?.studio ?? []);
