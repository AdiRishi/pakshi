import { type SiteDefinition } from "@repo/definition";
import { ownBindings, type Place, placeNames, places } from "@repo/definition/hosting";
import * as Schema from "effect/Schema";

import type { NewBinding, Version } from "../../cloudflare/workers.ts";
import { studioBinding } from "./assets-record.ts";

// What the two Workers of a site are bound to. A site in its owner's account and a project on Pakshi
// Cloud both get it from here, so that neither can miss something that the other has.

export const sharedSecret = "PAKSHI_SECRET";
/** The main address of the site, for links in email and for the way back from a payment. */
export const addressBinding = "SITE_ADDRESS";
/** The Runtime's own address, for links to Studio in emails to staff. */
const studioAddressBinding = "STUDIO_ADDRESS";

/** Where Cloudflare makes the site's object, which has the database. */
const placeBinding = "LOCATION_HINT";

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

/** The class of the site's object, as the Runtime's code exports it. */
export const siteObjectClass = "SiteObject";

export const runtimeBindings = ({
  place,
  bucket,
  searchIndex,
  address,
  studioAddress,
  ...host
}: {
  /** `null` to let Cloudflare choose one near whoever asks first. */
  readonly place: Place | null;
  readonly bucket: string;
  /** `null` for a site that never had a search. */
  readonly searchIndex: string | null;
  readonly address: string;
  /** Where staff open Studio. */
  readonly studioAddress: string;
  readonly JOBS: HostBinding;
  readonly EMAIL: HostBinding;
  readonly SITE: HostBinding;
  /** `null` where a version of the site can be opened by its ID before visitors get it. */
  readonly CANDIDATE: HostBinding | null;
  /** `null` where the owner pays for Workers AI. */
  readonly HOURS_HEARD_A_DAY: HostBinding | null;
  /** Names the version of the Worker, so that a command knows when new settings are in use. */
  readonly VERSION: HostBinding;
  readonly PAKSHI_SECRET: HostBinding;
  /**
   * Sessions of staff and visitors, their second step and the addresses of private files depend on
   * it, so every later version has the same.
   */
  readonly PAKSHI_KEY: HostBinding;
}) =>
  named({
    OBJECT: { type: "durable_object_namespace", class_name: siteObjectClass },
    ...(place !== null && { [placeBinding]: { type: "plain_text", text: places[place].hint } }),
    FILES: { type: "r2_bucket", bucket_name: bucket },
    IMAGES: { type: "images" },
    AI: { type: "ai" },
    BROWSER: { type: "browser" },
    [studioBinding]: { type: "assets" },
    ...(searchIndex !== null && { VECTORS: { type: "vectorize", index_name: searchIndex } }),
    [addressBinding]: { type: "plain_text", text: address },
    [studioAddressBinding]: { type: "plain_text", text: studioAddress },
    ...host,
  });

/** Whether a version of the Runtime Worker has the class. */
export const hasSiteObject = ({ bindings = [] }: Pick<Version, "bindings">) =>
  bindings.some(({ class_name }) => class_name === siteObjectClass);

/** The place for which a Runtime's object was made, or `null` if nobody chose one. */
export const readPlace = ({ bindings = [] }: Pick<Version, "bindings">) => {
  const hint = bindings.find(({ name }) => name === placeBinding)?.text;
  return placeNames.find((name) => places[name].hint === hint) ?? null;
};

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
