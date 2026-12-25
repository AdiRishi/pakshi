import { randomBytes } from "node:crypto";

import { ownBindings } from "@repo/definition/hosting";
import * as Redacted from "effect/Redacted";

import { fingerprint } from "../../build/fingerprint.ts";
import { type RuntimeBuild, runtimeCompatibility } from "../../build/runtime-build.ts";
import type { Asset } from "../../cloudflare/assets.ts";
import type { NewBinding, NewVersion, Version } from "../../cloudflare/workers.ts";
import type { Names } from "../finding/names.ts";
import { writeAssetsRecord } from "./assets-record.ts";
import { runtimeBindings, sharedSecret } from "./bindings.ts";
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

/** A new version of the Runtime, with the settings of the live one. */
export function runtimeVersion(
  names: Names,
  build: RuntimeBuild,
  {
    live,
    database,
    search,
    address,
    studioAddress,
    secret,
    label,
    studio,
  }: {
    readonly live: Version;
    readonly database: string;
    /** The database of the search, if the site has one. */
    readonly search: string | null;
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
  const kept = secretNames(live);
  return {
    main: build.main,
    modules: [...build.modules, writeAssetsRecord(build.studio, studio.kept)],
    compatibility: runtimeCompatibility,
    bindings: [
      ...runtimeBindings({
        database,
        bucket: names.bucket,
        search: search === null ? null : { database: search, index: names.searchIndex },
        address,
        studioAddress,
        version: build.version,
        JOBS: { type: "queue", queue_name: names.jobs },
        EMAIL: { type: "send_email" },
        SITE: { type: "service", service: names.site },
        CANDIDATE: null,
        HOURS_HEARD_A_DAY: null,
        VERSION: { type: "version_metadata" },
        PAKSHI_SECRET: secret ? { type: "secret_text", text: secret } : inherit(sharedSecret),
        PAKSHI_KEY: kept.includes(lastingKey)
          ? inherit(lastingKey)
          : { type: "secret_text", text: newKey() },
      }),
      ...kept.filter((name) => name !== sharedSecret && name !== lastingKey).map(inherit),
    ],
    assets: { proof: studio.proof, workerFirst: true },
    tag: writeLabel(label),
  };
}
