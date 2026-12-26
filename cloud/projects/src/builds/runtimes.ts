import { About, Files } from "@repo/cloud-contract/runtime";
import { noAddedModules } from "@repo/definition/hosting";
import {
  type BuildManifest,
  partsOfVersion,
  runtimeModules,
  studioFor,
  versionWith,
} from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { jsonObject, listObjects } from "../account/bucket.ts";
import type { Project } from "../platform.ts";
import { findFile, readFile } from "./store.ts";

const folder = "runtimes/";
const filesEnding = ".files.json";
const aboutEnding = ".json";
export const keysOf = (version: string) => ({
  about: folder + version + aboutEnding,
  files: folder + version + filesEnding,
});
const aboutOf = (version: string) => jsonObject(keysOf(version).about, About);
const filesOf = (version: string) => jsonObject(keysOf(version).files, Files);

/** All versions that are stored, in no order. */
export const listRuntimes = Effect.gen(function* () {
  const stored = yield* listObjects(folder);
  return stored.flatMap(({ key, writtenAt }) =>
    key.endsWith(filesEnding)
      ? []
      : [{ version: key.slice(0, -aboutEnding.length), publishedAt: new Date(writtenAt) }],
  );
});

/** A stored version, or `null`. */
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
    Effect.catchTag("ProjectRefused", () => Effect.succeed(null)),
  );
  return code === null ? null : withModules(runtime, hash, code);
});

/** The formats of a build with which a version works. */
export const findFormats = Effect.fn("findFormats")(function* (version: string) {
  const { accepts } = yield* readRuntime(version);
  return accepts;
});
