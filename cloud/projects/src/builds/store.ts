import { BuildManifest, fingerprint } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { readObject, writeObject } from "../account/objects.ts";
import type { Project } from "../platform.ts";
import { Refused } from "../refused.ts";

/** The folder of a project in the bucket with all builds. */
export const folderOf = ({ id }: Project) => `${id}/`;
export const filesFolder = (project: Project) => `${folderOf(project)}files/`;
const buildKey = (project: Project, build: string) => `${folderOf(project)}builds/${build}.json`;

const Stored = Schema.fromJsonString(BuildManifest);

/** Keeps a build under the hash of what is in it, so the same one is only there once. */
export const writeBuild = Effect.fn("writeBuild")(function* (
  project: Project,
  manifest: BuildManifest,
) {
  const text = yield* Schema.encodeEffect(Stored)(manifest).pipe(Effect.orDie);
  const build = fingerprint([text]);
  yield* writeObject(buildKey(project, build), new TextEncoder().encode(text));
  return build;
});

export const readBuild = Effect.fn("readBuild")(function* (project: Project, build: string) {
  const bytes = yield* readObject(buildKey(project, build));
  if (!bytes)
    return yield* new Refused({
      reason: `Pakshi Cloud no longer has the build ${build}. Deploy the site from its source instead.`,
    });
  return yield* Schema.decodeEffect(Stored)(new TextDecoder().decode(bytes)).pipe(
    Effect.mapError(({ message }) => new Refused({ reason: message })),
  );
});

export const readFile = Effect.fnUntraced(function* (project: Project, hash: string) {
  const bytes = yield* readObject(filesFolder(project) + hash);
  if (!bytes)
    return yield* new Refused({
      reason: "Some files of this build are missing on Pakshi Cloud. Deploy the site again.",
    });
  return bytes;
});
