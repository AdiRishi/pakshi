import { randomBytes } from "node:crypto";

import * as Redacted from "effect/Redacted";

import { fingerprint } from "../build/fingerprint.ts";
import { type RuntimeBuild, runtimeCompatibility } from "../build/runtime-build.ts";
import type { Asset } from "../cloudflare/assets.ts";
import type { NewBinding, NewVersion, Version } from "../cloudflare/workers.ts";
import { studioBinding, writeAssetsRecord } from "./assets-record.ts";
import { secretNames } from "./copy-version.ts";
import { type Label, writeLabel } from "./label.ts";
import type { Names } from "./names.ts";

export const sharedSecret = "PAKSHI_SECRET";
/** The main address of the site, for links in email and for the way back from a payment. */
export const addressBinding = "SITE_ADDRESS";
/** The Runtime's own address, for links to Studio in emails to staff. */
const studioAddressBinding = "STUDIO_ADDRESS";

/**
 * Sessions of staff and visitors, their second step and the addresses of private files depend on it.
 * It is made once, and every later version takes it over.
 */
const lastingKey = "PAKSHI_KEY";

const newKey = () => Redacted.make(randomBytes(32).toString("hex"));

/** The names that a secret can't have, because Pakshi sets them. */
export const ownBindings = [
  "DB",
  "JOBS",
  "FILES",
  "IMAGES",
  "EMAIL",
  "SEARCH",
  "AI",
  "VECTORS",
  "SITE",
  "PAKSHI",
  "ASSETS",
  "VERSION",
  studioBinding,
  "PAKSHI_KEY",
  "SIMULATED",
  sharedSecret,
  addressBinding,
  studioAddressBinding,
  "PAKSHI_VERSION",
];

/** A secret that Pakshi made, and that nobody has to know. */
export const isOwnSecret = (name: string) => ownBindings.includes(name);

export const readText = ({ bindings = [] }: Version, name: string) =>
  bindings.find((binding) => binding.name === name)?.text;

/** Changes with the code, and with what this file gives to it. */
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
  const inherited = secretNames(live).filter((name) => !(secret && name === sharedSecret));
  return {
    main: build.main,
    modules: [...build.modules, writeAssetsRecord(build.studio, studio.kept)],
    compatibility: runtimeCompatibility,
    bindings: [
      { type: "d1", name: "DB", id: database },
      { type: "queue", name: "JOBS", queue_name: names.jobs },
      { type: "r2_bucket", name: "FILES", bucket_name: names.bucket },
      { type: "images", name: "IMAGES" },
      { type: "assets", name: studioBinding },
      { type: "send_email", name: "EMAIL" },
      ...(search === null
        ? []
        : [
            { type: "d1", name: "SEARCH", id: search } as const,
            { type: "ai", name: "AI" } as const,
            { type: "vectorize", name: "VECTORS", index_name: names.searchIndex } as const,
          ]),
      { type: "service", name: "SITE", service: names.site },
      { type: "plain_text", name: "PAKSHI_VERSION", text: build.version },
      { type: "plain_text", name: addressBinding, text: address },
      { type: "plain_text", name: studioAddressBinding, text: studioAddress },
      { type: "version_metadata", name: "VERSION" },
      ...inherited.map((name): NewBinding => ({ type: "inherit", name, version_id: live.id })),
      ...(secret ? [{ type: "secret_text", name: sharedSecret, text: secret } as const] : []),
      ...(inherited.includes(lastingKey)
        ? []
        : [{ type: "secret_text", name: lastingKey, text: newKey() } as const]),
    ],
    assets: { proof: studio.proof, workerFirst: true },
    tag: writeLabel(label),
  };
}
