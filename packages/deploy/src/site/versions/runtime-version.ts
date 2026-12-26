import { randomBytes } from "node:crypto";

import { ownBindings, type Place } from "@repo/definition/hosting";
import * as Redacted from "effect/Redacted";

import { fingerprint } from "../../build/fingerprint.ts";
import {
  type RuntimeBuild,
  runtimeCompatibility,
  runtimeScript,
} from "../../build/runtime-build.ts";
import type { Asset } from "../../cloudflare/assets.ts";
import type { Module, NewBinding, NewVersion, Version } from "../../cloudflare/workers.ts";
import type { Names } from "../finding/names.ts";
import { writeAssetsRecord } from "./assets-record.ts";
import { runtimeBindings, sharedSecret, siteObjectClass } from "./bindings.ts";
import { secretNames } from "./copy-version.ts";
import { type Label, writeLabel } from "./label.ts";

/**
 * Sessions of staff and visitors, their second step and the addresses of private files depend on it.
 * It is made once, and every later version takes it over.
 */
const lastingKey = "PAKSHI_KEY";

const newKey = () => Redacted.make(randomBytes(32).toString("hex"));

export const readText = ({ bindings = [] }: Version, name: string) =>
  bindings.find((binding) => binding.name === name)?.text;

/** Changes with the code, and with what it is bound to. */
export const runtimeFingerprint = (build: RuntimeBuild) =>
  fingerprint([build.fingerprint, ...ownBindings]);

/** A new version of the Runtime Worker, with the settings of the live one. */
export function runtimeVersion(
  names: Names,
  build: RuntimeBuild,
  {
    live,
    kept,
    place,
    searchIndex,
    address,
    studioAddress,
    secret,
    label,
    studio,
  }: {
    readonly live: Version;
    /**
     * The modules of the versions that stay in the script, in their order: the one that visitors
     * get now, or all that the script has if nobody could say which one that is.
     */
    readonly kept: readonly Module[];
    readonly place: Place | null;
    /** The index of the search, if the site has one. */
    readonly searchIndex: string | null;
    readonly address: string;
    readonly studioAddress: string;
    readonly secret: Redacted.Redacted | null;
    readonly label: Label;
    /** What `uploadAssets` gave for its files. */
    readonly studio: { readonly proof: Redacted.Redacted; readonly kept: readonly Asset[] };
  },
): NewVersion {
  const inherit = (name: string) =>
    ({ type: "inherit", name, version_id: live.id }) satisfies NewBinding;
  const secrets = secretNames(live);
  const script = runtimeScript(kept, build.module);
  return {
    main: script.main,
    modules: [...script.modules, writeAssetsRecord(build.studio, studio.kept)],
    compatibility: runtimeCompatibility,
    objects: [siteObjectClass],
    bindings: [
      ...runtimeBindings({
        place,
        bucket: names.bucket,
        searchIndex,
        address,
        studioAddress,
        JOBS: { type: "queue", queue_name: names.jobs },
        EMAIL: { type: "send_email" },
        SITE: { type: "service", service: names.site },
        CANDIDATE: null,
        HOURS_HEARD_A_DAY: null,
        VERSION: { type: "version_metadata" },
        PAKSHI_SECRET: secret ? { type: "secret_text", text: secret } : inherit(sharedSecret),
        PAKSHI_KEY: secrets.includes(lastingKey)
          ? inherit(lastingKey)
          : { type: "secret_text", text: newKey() },
      }),
      ...secrets.filter((name) => name !== sharedSecret && name !== lastingKey).map(inherit),
    ],
    assets: { proof: studio.proof, workerFirst: true },
    tag: writeLabel(label),
  };
}
