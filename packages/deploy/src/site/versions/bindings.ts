import { type SiteDefinition } from "@repo/definition";
import { ownBindings, type Place, placeNames, places } from "@repo/definition/hosting";
import * as Schema from "effect/Schema";

import type { NewBinding, Version } from "../../cloudflare/workers.ts";

// What the two Workers of a site are bound to. A site in its owner's account and a project on Pakshi
// Cloud both get it from here, so that neither can miss something that the other has.

/** The main address of the site, for links in email and for the way back from a payment. */
export const addressBinding = "SITE_ADDRESS";
/** The Runtime's own address, for links to Studio in emails to staff. */
export const studioAddressBinding = "STUDIO_ADDRESS";
/** With this, the Runtime of a standalone site knows whose administrators can recover Studio. */
export const accountBinding = "PAKSHI_ACCOUNT";

/** Where Cloudflare makes the site's object, which has the database. */
const placeBinding = "LOCATION_HINT";

const ownNames: ReadonlySet<string> = new Set(ownBindings);

/** A name that the site's owner chooses for something that the site is bound to. */
const nameSuchAs = (example: string) =>
  Schema.String.check(
    Schema.isPattern(/^[A-Z][A-Z0-9_]*$/u, {
      message: `Use capital letters, numbers and underscores, such as ${example}`,
    }),
    Schema.makeFilter((name) =>
      ownNames.has(name) || name.startsWith("PAKSHI_") ? "Pakshi sets this one itself" : true,
    ),
  );

export const SecretName = nameSuchAs("STRIPE_SECRET_KEY");

export const WorkerName = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9_-]+$/u, { message: "Write the name of a Worker" }),
);

/** Other Workers of the owner's account that the site's code can call, by the name of the binding. */
export const Services = Schema.Record(nameSuchAs("WAREHOUSE"), WorkerName);
export type Services = typeof Services.Type;

export const serviceBindings = (services: Services): readonly NewBinding[] =>
  Object.entries(services).map(([name, service]) => ({ type: "service", name, service }));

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
  visits,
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
  readonly visits: { readonly service: string; readonly site: string } | null;
  /** `null` where the owner pays for the work of the site. */
  readonly JOBS_A_MINUTE: HostBinding | null;
  readonly PAKSHI_TURNSTILE?: HostBinding;
  readonly [accountBinding]?: HostBinding;
  readonly HOSTED_SEARCH?: HostBinding;
  readonly HOSTED_AUDIO?: HostBinding;
  readonly HOSTED_REPORTING?: HostBinding;
  readonly HOSTED_STORAGE?: HostBinding;
  readonly BACKUPS: HostBinding | null;
  readonly EMAIL: HostBinding | null;
  readonly SIMULATED?: { readonly type: "plain_text"; readonly text: "preview" };
  readonly SITE: HostBinding;
  /** `null` where a version of the site can be opened by its ID before visitors get it. */
  readonly CANDIDATE: HostBinding | null;
  /** `null` where the files for a command's keys are in the site's own bucket. */
  readonly DEPLOYERS: HostBinding | null;
  /** `null` where the owner pays for Workers AI. */
  readonly HOURS_HEARD_A_DAY: HostBinding | null;
  /** `null` where the owner's own account sends the emails. */
  readonly CODES_A_DAY: HostBinding | null;
  /** Names the version of the Worker, so that a command knows when new settings are in use. */
  readonly VERSION: HostBinding;
}) =>
  named({
    OBJECT: { type: "durable_object_namespace", class_name: siteObjectClass },
    ...(place !== null && { [placeBinding]: { type: "plain_text", text: places[place].hint } }),
    FILES: { type: "r2_bucket", bucket_name: bucket },
    IMAGES: { type: "images" },
    ...(!host.SIMULATED && { AI: { type: "ai" }, BROWSER: { type: "browser" } }),
    ...(visits &&
      !host.SIMULATED && {
        VISITS: { type: "service", service: visits.service, props: { site: visits.site } },
        // Cloudflare omits service props on reads. A later version needs the same identity.
        VISITS_SITE: { type: "plain_text", text: visits.site },
      }),
    ASSETS: { type: "assets" },
    ...(!host.SIMULATED &&
      searchIndex !== null && { AI_SEARCH: { type: "ai_search", instance_name: searchIndex } }),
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
    readonly WORKFLOWS: HostBinding;
    readonly VERSION: HostBinding;
  },
) =>
  named({
    ASSETS: { type: "assets" },
    WORKFLOWS: handlers.workflows.length ? WORKFLOWS : null,
    ...host,
  });
