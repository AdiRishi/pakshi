import { workerCompatibility } from "@repo/definition/hosting";
import { type BuildManifest, filesOf } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { signUpload } from "../account/bucket-with-keys.ts";
import { Refused } from "../outcome.ts";
import type { Project } from "../platform.ts";
import { fileKey, readBuild, writeBuild } from "./store.ts";
import { tidyBuilds } from "./tidy.ts";

/** `converge` reads each file for the candidate and for the live site, in one run of a Worker. */
const mostFiles = 1_000;
/** `converge` holds a few files at once, in the 128 MB of a Worker. */
const largestFile = 10_000_000;
/** Cloudflare takes 64 MB, but `converge` holds all of it, and once more in the upload. */
const mostCode = 20_000_000;
const mostBytes = 500_000_000;

const sizeOf = (files: readonly { readonly size: number }[]) =>
  files.reduce((sum, { size }) => sum + size, 0);

/** Why the platform doesn't take a build, or `null`. */
function refuse(manifest: BuildManifest) {
  // The type has none, and a command can send whatever it likes. A site may never name a binding.
  if ("services" in manifest) return "A site on Pakshi Cloud can't be bound to other Workers.";
  const { compatibility, modules, assets, added } = manifest;
  const flags = compatibility.flags.filter(
    (flag) => !workerCompatibility.compatibilityFlags.includes(flag),
  );
  if (flags.length)
    return `Pakshi Cloud doesn't allow the compatibility flag ${flags.join(", ")}. Remove it from the site's vite.config.ts.`;
  const code = added ? [...modules, added] : modules;
  const files = [...code, ...assets];
  if (files.length > mostFiles)
    return `The site has ${files.length} files, and Pakshi Cloud takes ${mostFiles}. Move photos into Studio.`;
  if (files.some(({ size }) => size > largestFile))
    return "The site has a file of more than 10 MB. Make it smaller, or upload it in Studio.";
  if (sizeOf(code) > mostCode)
    return "The site has more than 20 MB of code for the server. Remove large packages from it, or move their data into files.";
  if (sizeOf(files) > mostBytes)
    return "The site has more than 500 MB of files. Move photos and videos into Studio.";
  return null;
}

/** Refuses a build that the platform can't take. */
export const checkLimits = Effect.fnUntraced(function* (manifest: BuildManifest) {
  const reason = refuse(manifest);
  if (reason !== null) return yield* new Refused({ reason });
});

/** The files of a build that the platform doesn't have in the right size. */
export const filesMissing = (manifest: BuildManifest, known: ReadonlyMap<string, number>) =>
  [...filesOf(manifest).values()].filter(({ hash, size }) => known.get(hash) !== size);

/**
 * Takes the manifest of a build, and says which of its files the platform doesn't have yet. The
 * command uploads those and asks again. The build can be deployed once nothing is missing. `needed` are
 * the builds that have to stay, the most important first.
 */
export const offerBuild = Effect.fn("offerBuild")(function* (
  project: Project,
  manifest: BuildManifest,
  needed: readonly string[],
) {
  yield* checkLimits(manifest);
  // Before the look at what is there, so that another offer doesn't delete the files of this one.
  const build = yield* writeBuild(project, manifest);
  const known = yield* tidyBuilds(project, { build, manifest }, needed);
  return { build, missing: filesMissing(manifest, known) };
});

/** The same, with an address for each missing file to which a computer uploads it with `PUT`. */
export const offerWithAddresses = Effect.fnUntraced(function* (
  project: Project,
  manifest: BuildManifest,
  needed: readonly string[],
) {
  const { build, missing } = yield* offerBuild(project, manifest, needed);
  const uploads = yield* Effect.forEach(
    missing,
    ({ hash, size }) =>
      Effect.map(signUpload(fileKey(project, hash), { hash, size }), (upload) => ({
        hash,
        ...upload,
      })),
    { concurrency: 16 },
  );
  return { build, missing: uploads };
});

/** Where a file goes that a build has, and how large it is. Nobody can upload anything else. */
export const findUpload = Effect.fnUntraced(function* (
  project: Project,
  build: string,
  hash: string,
) {
  const file = filesOf(yield* readBuild(project, build)).get(hash);
  if (!file) return yield* new Refused({ reason: "This build has no such file." });
  return { key: fileKey(project, hash), size: file.size };
});
