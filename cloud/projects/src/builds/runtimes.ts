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
import { ProjectRefused } from "../outcome.ts";
import type { Project } from "../platform.ts";
import { readRuntimeAdditions } from "./runtime-additions.ts";
import { findFile } from "./store.ts";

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
    enforcesStaffScope: about.enforcesStaffScope === true,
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

/** A retained version has only a short suffix. A new build also names the exact file. */
export const runtimeOfVersion = Effect.fnUntraced(function* (
  project: Project,
  version: string,
  expectedHash?: string | null,
) {
  const { pakshi, added } = partsOfVersion(version);
  const runtime = yield* findRuntime(pakshi);
  if (!runtime)
    return yield* new ProjectRefused({
      reason: `Pakshi Cloud needs Runtime ${pakshi}. Ask the operator to restore it before deploying.`,
    });
  if (added === null) return withModules(runtime, null, noAddedModules);
  const hash = yield* findFile(project, added);
  if (!hash || (expectedHash !== undefined && hash !== expectedHash))
    return yield* new ProjectRefused({
      reason: `Pakshi Cloud needs the modules for Runtime ${version}. Upload that build again.`,
    });
  return withModules(runtime, hash, yield* readRuntimeAdditions(project, hash));
});

export const runtimeForBuild = (project: Project, version: string, { added }: BuildManifest) => {
  const hash = added?.hash ?? null;
  return runtimeOfVersion(project, versionWith(version, hash), hash);
};

/** The formats of a build with which a version works. */
export const findFormats = Effect.fn("findFormats")(function* (version: string) {
  const { accepts } = yield* readRuntime(version);
  return accepts;
});
