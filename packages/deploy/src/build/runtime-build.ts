import { acceptedFormats, type FormatRange, workerCompatibility } from "@repo/definition";

import type { Module } from "../cloudflare/workers.ts";
import { moduleOf } from "./files.ts";
import { fingerprint } from "./fingerprint.ts";

export interface RuntimeBuild {
  /** Pakshi's version and a hash of the code. The Runtime tells it when asked. */
  readonly version: string;
  readonly fingerprint: string;
  /** The sites that it works with. */
  readonly accepts: FormatRange;
  readonly main: string;
  readonly modules: readonly Module[];
}

export const runtimeCompatibility = {
  date: workerCompatibility.compatibilityDate,
  flags: workerCompatibility.compatibilityFlags,
};

/** The Runtime is one file, and the same for every site. */
export function runtimeBuildOf(pakshi: string, code: Uint8Array): RuntimeBuild {
  const hash = fingerprint([code, JSON.stringify(runtimeCompatibility)]);
  return {
    version: `${pakshi}-${hash.slice(0, 12)}`,
    fingerprint: hash,
    accepts: acceptedFormats,
    main: "worker.js",
    modules: [moduleOf("worker.js", code)],
  };
}
