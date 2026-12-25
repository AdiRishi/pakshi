import { randomBytes } from "node:crypto";

import * as Redacted from "effect/Redacted";

import { fingerprint } from "../build/fingerprint.ts";
import { type RuntimeBuild, runtimeCompatibility } from "../build/runtime-build.ts";
import type { NewBinding, NewVersion, Version } from "../cloudflare/workers.ts";
import { secretNames } from "./copy-version.ts";
import { type Label, writeLabel } from "./label.ts";
import type { Names } from "./names.ts";
import { tokenBinding } from "./runtime-client.ts";

export const sharedSecret = "PAKSHI_SECRET";
/** The main address of the site, for links in email and for the way back from a payment. */
export const addressBinding = "SITE_ADDRESS";

/**
 * Sessions of staff and visitors, their second step and the addresses of private files depend on it.
 * It is made once, and every later version takes it over.
 */
const lastingKey = "PAKSHI_KEY";

const random = () => randomBytes(32).toString("hex");
const newKey = () => Redacted.make(random());

export const newToken = (): NewBinding => ({
  type: "plain_text",
  name: tokenBinding,
  text: random(),
});

/** The names that a secret can't have, because Pakshi sets them. */
export const ownBindings = [
  "DB",
  "JOBS",
  "FILES",
  "IMAGES",
  "EMAIL",
  "SITE",
  "PAKSHI",
  "ASSETS",
  "VERSION",
  "PAKSHI_KEY",
  "SIMULATED",
  sharedSecret,
  tokenBinding,
  addressBinding,
  "PAKSHI_VERSION",
];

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
    address,
    secret,
    label,
  }: {
    readonly live: Version;
    readonly database: string;
    readonly address: string;
    readonly secret: Redacted.Redacted | null;
    readonly label: Label;
  },
): NewVersion {
  const inherited = secretNames(live).filter((name) => !(secret && name === sharedSecret));
  return {
    main: build.main,
    modules: build.modules,
    compatibility: runtimeCompatibility,
    bindings: [
      { type: "d1", name: "DB", id: database },
      { type: "queue", name: "JOBS", queue_name: names.jobs },
      { type: "r2_bucket", name: "FILES", bucket_name: names.bucket },
      { type: "images", name: "IMAGES" },
      { type: "send_email", name: "EMAIL" },
      { type: "service", name: "SITE", service: names.site },
      { type: "plain_text", name: "PAKSHI_VERSION", text: build.version },
      { type: "plain_text", name: addressBinding, text: address },
      newToken(),
      ...inherited.map((name): NewBinding => ({ type: "inherit", name, version_id: live.id })),
      ...(secret ? [{ type: "secret_text", name: sharedSecret, text: secret } as const] : []),
      ...(inherited.includes(lastingKey)
        ? []
        : [{ type: "secret_text", name: lastingKey, text: newKey() } as const]),
    ],
    assets: null,
    tag: writeLabel(label),
  };
}
