import type { SiteDefinition } from "@repo/definition";
import * as Schema from "effect/Schema";

import type { NewBinding } from "../../cloudflare/workers.ts";
import { studioBinding } from "./assets-record.ts";

// What the two Workers of a site are bound to. A site in its owner's account and a project on Pakshi
// Cloud both get it from here, so that neither can miss something that the other has.

export const sharedSecret = "PAKSHI_SECRET";
/** The main address of the site, for links in email and for the way back from a payment. */
export const addressBinding = "SITE_ADDRESS";
/** The Runtime's own address, for links to Studio in emails to staff. */
const studioAddressBinding = "STUDIO_ADDRESS";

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
  "HOURS_HEARD_A_DAY",
  "SITE",
  "CANDIDATE",
  "WORKFLOWS",
  "PREVIEW",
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
] as const;

const ownNames: ReadonlySet<string> = new Set(ownBindings);
/** A secret that Pakshi made, and that nobody has to know. */
export const isOwnSecret = (name: string) => ownNames.has(name);

export const SecretName = Schema.String.check(
  Schema.isPattern(/^[A-Z][A-Z0-9_]*$/u, {
    message: "Use capital letters, numbers and underscores, such as STRIPE_SECRET_KEY",
  }),
  Schema.makeFilter((name) =>
    isOwnSecret(name) || name.startsWith("PAKSHI_") ? "Pakshi sets this one itself" : true,
  ),
);

type Unnamed<Binding> = Binding extends NewBinding ? Omit<Binding, "name"> : never;
/** One that an owner's account and Pakshi Cloud make in different ways. */
type HostBinding = Unnamed<NewBinding>;

const named = (bindings: {
  readonly [Name in (typeof ownBindings)[number]]?: HostBinding | null;
}): readonly NewBinding[] =>
  Object.entries(bindings).flatMap(([name, binding]) => (binding ? [{ ...binding, name }] : []));

export const runtimeBindings = ({
  database,
  bucket,
  search,
  address,
  studioAddress,
  version,
  ...host
}: {
  readonly database: string;
  readonly bucket: string;
  /** `null` for a site that never had a search. */
  readonly search: { readonly database: string; readonly index: string } | null;
  readonly address: string;
  /** Where staff open Studio. */
  readonly studioAddress: string;
  /** Pakshi's version, with a hash of the Runtime's files. */
  readonly version: string;
  readonly JOBS: HostBinding;
  readonly EMAIL: HostBinding;
  readonly SITE: HostBinding;
  /** `null` where a version of the site can be opened by its ID before visitors get it. */
  readonly CANDIDATE: HostBinding | null;
  /** `null` where the owner pays for Workers AI. */
  readonly HOURS_HEARD_A_DAY: HostBinding | null;
  /** Names this version when a deployment asks who answers. */
  readonly VERSION: HostBinding;
  readonly PAKSHI_SECRET: HostBinding;
  /**
   * Sessions of staff and visitors, their second step and the addresses of private files depend on
   * it, so every later version has the same.
   */
  readonly PAKSHI_KEY: HostBinding;
}) =>
  named({
    DB: { type: "d1", id: database },
    FILES: { type: "r2_bucket", bucket_name: bucket },
    IMAGES: { type: "images" },
    AI: { type: "ai" },
    [studioBinding]: { type: "assets" },
    ...(search && {
      SEARCH: { type: "d1", id: search.database },
      VECTORS: { type: "vectorize", index_name: search.index },
    }),
    [addressBinding]: { type: "plain_text", text: address },
    [studioAddressBinding]: { type: "plain_text", text: studioAddress },
    PAKSHI_VERSION: { type: "plain_text", text: version },
    ...host,
  });

/** The secrets in the definition come on top, from where the owner has put them. */
export const siteBindings = (
  { handlers }: SiteDefinition,
  {
    WORKFLOWS,
    ...host
  }: {
    readonly PAKSHI: HostBinding;
    /** Only a site that has some gets it, and a preview never does. */
    readonly WORKFLOWS: HostBinding | null;
    /** Tells a build that visitors don't get to say so on its pages. */
    readonly PREVIEW?: HostBinding;
    readonly VERSION: HostBinding;
    readonly PAKSHI_SECRET: HostBinding;
  },
) =>
  named({
    ASSETS: { type: "assets" },
    WORKFLOWS: handlers.workflows.length ? WORKFLOWS : null,
    ...host,
  });
