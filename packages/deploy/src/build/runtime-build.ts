import { acceptedFormats, type FormatRange } from "@repo/definition";
import { workerCompatibility } from "@repo/definition/hosting";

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
  readonly module: Module;
  /** Studio, which the Runtime serves. */
  readonly studio: readonly AssetWithBytes[];
}

/** What the module of a version of the Runtime is called in the Runtime Worker's script. */
const runtimeModuleName = (version: string) => `runtime-${version}.js`;
export const runtimeModule = (version: string, code: Uint8Array) =>
  moduleOf(runtimeModuleName(version), code);
const versionOfModule = /^runtime-(.+)\.js$/u;
export const runtimeVersionOf = ({ name }: Pick<Module, "name">) => versionOfModule.exec(name)?.[1];

/** Where the page of a version's Studio is among the files. A built Runtime has it as "local". */
export const studioPageOf = (version: string) => `/studio/v/${version}/index.html`;

const entryName = "worker.js";

/**
 * The script of a Runtime Worker: the versions of the Runtime that it keeps and the new one, and an
 * entry that names them. The first is live until the site's object has a row that says otherwise.
 * The shell comes from the last, which is the newest.
 */
export function runtimeScript(kept: readonly Module[], newest: Module) {
  const versions = [...kept, newest];
  const loaders = versions.map((module) => {
    const name = JSON.stringify(runtimeVersionOf(module));
    return module === newest
      ? `${name}: async () => newest`
      : `${name}: () => import("./${module.name}")`;
  });
  const entry = `import * as newest from "./${newest.name}";
const made = newest.shell({ ${loaders.join(", ")} });
export default made.Entrance;
export const SiteObject = made.SiteObject;
`;
  return {
    main: entryName,
    modules: [
      { ...textModule(entryName, entry), content_type: "application/javascript+module" },
      ...versions,
    ],
  };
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
    module: runtimeModule(version, code),
    studio: built.map((asset) =>
      asset.path === studioPageOf("local") ? { ...asset, path: studioPageOf(version) } : asset,
    ),
  };
}
