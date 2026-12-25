import { acceptedFormats, type FormatRange } from "@repo/definition";
import { workerCompatibility } from "@repo/definition/hosting";

import type { Module } from "../cloudflare/workers.ts";
import { assetOf, type AssetWithBytes, moduleOf, type BuiltFile } from "./files.ts";
import { fingerprint } from "./fingerprint.ts";

export interface RuntimeBuild {
  /** Pakshi's version and a hash of its files. The Runtime tells it when asked. */
  readonly version: string;
  readonly fingerprint: string;
  /** The sites that it works with. */
  readonly accepts: FormatRange;
  readonly main: string;
  readonly modules: readonly Module[];
  /** Studio, which the Runtime serves. */
  readonly studio: readonly AssetWithBytes[];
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
  const studio = studioFiles.map(assetOf);
  const hash = fingerprint([
    code,
    JSON.stringify(runtimeCompatibility),
    ...studio.flatMap((asset) => [asset.path, asset.hash]),
  ]);
  return {
    version: `${pakshi}-${hash.slice(0, 12)}`,
    fingerprint: hash,
    accepts: acceptedFormats,
    main: "worker.js",
    modules: [moduleOf("worker.js", code)],
    studio,
  };
}
