import { createHash } from "node:crypto";

import { isPreviewName, previewFolder } from "@repo/cloud-edge/names";
import { BuildId, BuildManifest, encodeBuild } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  deleteObject,
  listFolders,
  listObjects,
  readObject,
  writeObject,
} from "../account/bucket.ts";
import { ProjectRefused } from "../outcome.ts";
import type { Project } from "../platform.ts";

const allFolders = "projects/";
/** The folder of a project in the bucket with all builds. */
export const folderOf = ({ id, name }: Project) =>
  isPreviewName(name) ? previewFolder(name) : `${allFolders}${id}/`;
/** The IDs of all projects that have one. */
export const listFolderOwners = listFolders(allFolders);
const filesFolder = (project: Project) => `${folderOf(project)}files/`;
export const fileKey = (project: Project, hash: string) => filesFolder(project) + hash;
export const buildsFolder = (project: Project) => `${folderOf(project)}builds/`;
export const buildKey = (project: Project, build: string) =>
  `${buildsFolder(project)}${build}.json`;

const Stored = Schema.fromJsonString(BuildManifest);
const isBuildId = Schema.is(BuildId);

/** Keeps a build under the hash of what is in it, so the same one is only there once. */
export const writeBuild = Effect.fn("writeBuild")(function* (
  project: Project,
  manifest: BuildManifest,
) {
  const { text, build } = yield* encodeBuild(manifest);
  yield* writeObject(buildKey(project, build), new TextEncoder().encode(text));
  return build;
});

/** The builds that a project has. */
export const listBuilds = Effect.fn("listBuilds")(function* (project: Project) {
  const found = yield* listObjects(buildsFolder(project));
  return { builds: found.map(({ key }) => key.replace(/\.json$/u, "")) };
});

/** The size of each file that a project has, by its hash. */
export const listFiles = (project: Project) =>
  Effect.map(
    listObjects(filesFolder(project)),
    (files) => new Map(files.map(({ key, size }) => [key, size])),
  );

export const readBuild = Effect.fn("readBuild")(function* (project: Project, build: string) {
  // Anything else could lead out of the project's folder.
  const found = isBuildId(build) ? yield* readObject(buildKey(project, build)) : null;
  if (!found)
    return yield* new ProjectRefused({
      reason: `Pakshi Cloud no longer has the build ${build}. Deploy the site from its source instead.`,
    });
  return yield* Schema.decodeEffect(Stored)(new TextDecoder().decode(found.bytes)).pipe(
    Effect.mapError(({ message }) => new ProjectRefused({ reason: message })),
  );
});

/** The hash of the file whose hash begins like this, or `null`. */
export const findFile = Effect.fnUntraced(function* (project: Project, beginning: string) {
  const [found, other] = yield* listObjects(fileKey(project, beginning));
  if (other)
    return yield* new ProjectRefused({
      reason: `Several files match Runtime version suffix ${beginning}. Ask the operator to resolve the ambiguity before deploying.`,
    });
  return found ? beginning + found.key : null;
});

/** Whoever uploaded a file only said what is in it, so its hash is checked here. */
export const readFile = Effect.fnUntraced(function* (project: Project, hash: string) {
  const key = fileKey(project, hash);
  const found = yield* readObject(key);
  if (found && createHash("sha256").update(found.bytes).digest("hex") === hash) return found.bytes;
  // Otherwise the next offer would find it there, and not ask for the right one.
  if (found) yield* deleteObject(key);
  return yield* new ProjectRefused({
    reason: "Some files of this build are missing on Pakshi Cloud. Deploy the site again.",
  });
});
