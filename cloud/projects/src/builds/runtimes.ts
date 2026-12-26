import { noAddedModules } from "@repo/definition/hosting";
import {
  type BuildManifest,
  partsOfVersion,
  type RuntimeBuild,
  runtimeCompatibility,
  runtimeModules,
  studioFor,
  versionWith,
} from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { jsonObject, listObjects, writeObject } from "../account/bucket.ts";
import type { Project } from "../platform.ts";
import { findFile, readFile } from "./store.ts";

const Asset = Schema.Struct({ path: Schema.String, hash: Schema.String, size: Schema.Int });

/** What each deployment has to know. */
const About = Schema.Struct({
  accepts: Schema.Struct({ oldest: Schema.Int, newest: Schema.Int }),
  compatibility: Schema.Struct({ date: Schema.String, flags: Schema.Array(Schema.String) }),
  studio: Schema.Array(Asset),
});
/**
 * The code and Studio. They are one object, because each deployment of a Runtime reads all of it,
 * and Studio alone has almost two hundred files.
 */
const Files = Schema.Struct({
  /** The one file that is this version of the Runtime. */
  code: Schema.Uint8ArrayFromBase64,
  studio: Schema.Array(Schema.Struct({ ...Asset.fields, bytes: Schema.Uint8ArrayFromBase64 })),
});
const folder = "runtimes/";
const filesEnding = ".files.json";
const aboutEnding = ".json";
export const keysOf = (version: string) => ({
  about: folder + version + aboutEnding,
  files: folder + version + filesEnding,
});
const aboutOf = (version: string) => jsonObject(keysOf(version).about, About);
const filesOf = (version: string) => jsonObject(keysOf(version).files, Files);

/** The two files that are kept of a version. */
export const packRuntime = Effect.fnUntraced(function* ({ accepts, code, studio }: RuntimeBuild) {
  const compatibility = runtimeCompatibility;
  return yield* Effect.orDie(
    Effect.all({
      about: Schema.encodeEffect(Schema.fromJsonString(About))({ accepts, compatibility, studio }),
      files: Schema.encodeEffect(Schema.fromJsonString(Files))({
        code: new Uint8Array(code),
        studio,
      }),
    }),
  );
});

/** Makes a version of Pakshi's Runtime available to all projects. None gets it by this. */
export const publishRuntime = Effect.fn("publishRuntime")(function* (build: RuntimeBuild) {
  const keys = keysOf(build.version);
  const { about, files } = yield* packRuntime(build);
  yield* writeObject(keys.files, new TextEncoder().encode(files));
  // Last, because it says that the version is there.
  yield* writeObject(keys.about, new TextEncoder().encode(about));
});

/** All versions that `publishRuntime` has stored, in no order. */
export const listRuntimes = Effect.gen(function* () {
  const stored = yield* listObjects(folder);
  return stored.flatMap(({ key, writtenAt }) =>
    key.endsWith(filesEnding)
      ? []
      : [{ version: key.slice(0, -aboutEnding.length), publishedAt: new Date(writtenAt) }],
  );
});

/** A version that `publishRuntime` has stored, or `null`. */
const findRuntime = Effect.fn("findRuntime")(function* (version: string) {
  const about = yield* aboutOf(version).read;
  if (!about) return null;
  return {
    version,
    ...about,
    readFiles: filesOf(version).read.pipe(
      Effect.flatMap((files) => Effect.fromNullishOr(files)),
      Effect.orDie,
    ),
  };
});
type Stored = NonNullable<Effect.Success<ReturnType<typeof findRuntime>>>;

export const readRuntime = Effect.fn("readRuntime")(function* (version: string) {
  const found = yield* findRuntime(version);
  // The operator chooses the version, so this is a mistake of ours.
  if (!found) return yield* Effect.die(new Error(`There is no Runtime ${version}.`));
  return found;
});

/** A stored version for one project, with the modules that its site added. */
const withModules = (runtime: Stored, hash: string | null, added: string) => {
  const version = versionWith(runtime.version, hash);
  return {
    ...runtime,
    version,
    studio: studioFor(version, runtime.studio),
    readFiles: Effect.map(runtime.readFiles, ({ code, studio }) => ({
      modules: runtimeModules(version, code, added),
      studio: studioFor(version, studio),
    })),
  };
};
export type ProjectRuntime = ReturnType<typeof withModules>;

const asText = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** The Runtime that a build of a project needs. */
export const runtimeForBuild = Effect.fnUntraced(function* (
  project: Project,
  version: string,
  { added }: BuildManifest,
) {
  const runtime = yield* readRuntime(version);
  if (!added) return withModules(runtime, null, noAddedModules);
  const code = asText(yield* readFile(project, added.hash));
  return withModules(runtime, added.hash, code);
});

/** A version that the project's script has, by its whole name. `null` if its files are gone. */
export const findRuntimeOf = Effect.fnUntraced(function* (project: Project, version: string) {
  const { pakshi, added } = partsOfVersion(version);
  const runtime = yield* findRuntime(pakshi);
  if (!runtime) return null;
  if (added === null) return withModules(runtime, null, noAddedModules);
  const hash = yield* findFile(project, added);
  if (hash === null) return null;
  const code = yield* readFile(project, hash).pipe(
    Effect.map(asText),
    Effect.catchTag("Refused", () => Effect.succeed(null)),
  );
  return code === null ? null : withModules(runtime, hash, code);
});

/** The formats of a build with which a version works. */
export const findFormats = Effect.fn("findFormats")(function* (version: string) {
  const { accepts } = yield* readRuntime(version);
  return accepts;
});
