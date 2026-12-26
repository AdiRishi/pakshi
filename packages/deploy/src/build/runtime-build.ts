import { createHash } from "node:crypto";

import { acceptedFormats, type FormatRange } from "@repo/definition";
import { addedModulesFile, noAddedModules, workerCompatibility } from "@repo/definition/hosting";

import type { Module } from "../cloudflare/workers.ts";
import { assetOf, type AssetWithBytes, moduleOf, textModule, type BuiltFile } from "./files.ts";
import { fingerprint } from "./fingerprint.ts";

export interface RuntimeBuild {
  /** Pakshi's version and a hash of its files. It names this version in the site's object. */
  readonly version: string;
  readonly fingerprint: string;
  /** The sites that it works with. */
  readonly accepts: FormatRange;
  /** The one file that is this version of the Runtime. */
  readonly code: Uint8Array;
  /** The file with the modules that the site added. */
  readonly added: string;
  /** Studio, which the Runtime serves. */
  readonly studio: readonly AssetWithBytes[];
}

const codeName = "worker.js";
const javaScript = (name: string, code: string): Module => ({
  ...textModule(name, code),
  content_type: "application/javascript+module",
});

/**
 * The files of one version of the Runtime in the Runtime Worker's script. They have a folder of their
 * own, because each version imports the modules that the site added under the same name.
 */
export const runtimeModules = (
  version: string,
  code: Uint8Array,
  added = noAddedModules,
): readonly Module[] => [
  moduleOf(`runtime-${version}/${codeName}`, code),
  javaScript(`runtime-${version}/${addedModulesFile}`, added),
];
const versionOfModule = /^runtime-([^/]+)\//u;
export const runtimeVersionOf = ({ name }: Pick<Module, "name">) => versionOfModule.exec(name)?.[1];

const addedEnd = /-m([0-9a-f]{12})$/u;
/** What a version is called in a site that added modules, from the SHA-256 of their file. */
export const versionWith = (version: string, added: string | null) =>
  added === null ? version : `${version}-m${added.slice(0, 12)}`;
/** The version of Pakshi behind it, and how the hash of its modules begins. */
export const partsOfVersion = (version: string) => ({
  pakshi: version.replace(addedEnd, ""),
  added: addedEnd.exec(version)?.[1] ?? null,
});

/**
 * Whether a failed deployment has to go back to the version before. Pakshi's own versions work with
 * every live site. What a site added only has to fit the build that it came with.
 */
export const hasOtherModules = (before: string, next: string) =>
  partsOfVersion(before).added !== partsOfVersion(next).added;

/** Where the page of a version's Studio is among the files. A built Runtime has it as "local". */
export const studioPageOf = (version: string) => `/studio/v/${version}/index.html`;

/**
 * The script of a Runtime Worker: the versions of the Runtime that it keeps and the new one, and an
 * entry that names them. The first is live until the site's object has a row that says otherwise.
 * The shell comes from the last, which is the newest.
 */
export function runtimeScript(kept: readonly Module[], newest: string, modules: readonly Module[]) {
  const all = [...kept, ...modules];
  const names = new Set(all.flatMap((module) => runtimeVersionOf(module) ?? []));
  const fileOf = (version: string) => JSON.stringify(`./runtime-${version}/${codeName}`);
  const loaders = [...names].map((version) =>
    version === newest
      ? `${JSON.stringify(version)}: async () => newest`
      : `${JSON.stringify(version)}: () => import(${fileOf(version)})`,
  );
  const entry = `import * as newest from ${fileOf(newest)};
const made = newest.shell({ ${loaders.join(", ")} });
export default made.Entrance;
export const SiteObject = made.SiteObject;
`;
  return { main: codeName, modules: [javaScript(codeName, entry), ...all] };
}

export const runtimeCompatibility = {
  date: workerCompatibility.compatibilityDate,
  flags: workerCompatibility.compatibilityFlags,
};

/** The Runtime is one file and Studio beside it, the same for every site. */
export function runtimeBuildOf(
  pakshi: string,
  code: Uint8Array,
  studioFiles: readonly BuiltFile[],
): RuntimeBuild {
  const built = studioFiles.map(assetOf);
  const hash = fingerprint([
    code,
    JSON.stringify(runtimeCompatibility),
    ...built.flatMap((asset) => [asset.path, asset.hash]),
  ]);
  const version = `${pakshi}-${hash.slice(0, 12)}`;
  return {
    version,
    fingerprint: hash,
    accepts: acceptedFormats,
    code,
    added: noAddedModules,
    studio: built.map((asset) =>
      asset.path === studioPageOf("local") ? { ...asset, path: studioPageOf(version) } : asset,
    ),
  };
}

/** Each version has its own page of Studio, and shares the other files. */
export const studioFor = <Asset extends { readonly path: string }>(
  version: string,
  studio: readonly Asset[],
) => {
  const own = studioPageOf(partsOfVersion(version).pakshi);
  return studio.map((asset) =>
    asset.path === own ? { ...asset, path: studioPageOf(version) } : asset,
  );
};

/** The Runtime of a site that added these modules. */
export function withModules(runtime: RuntimeBuild, added: string): RuntimeBuild {
  if (added === noAddedModules) return runtime;
  const hash = createHash("sha256").update(added).digest("hex");
  const version = versionWith(runtime.version, hash);
  return {
    ...runtime,
    version,
    fingerprint: fingerprint([runtime.fingerprint, hash]),
    added,
    studio: studioFor(version, runtime.studio),
  };
}
