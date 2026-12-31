import type {
  Ai,
  BrowserRun,
  DurableObjectLocationHint,
  DurableObjectNamespace,
  Fetcher,
  ImagesBinding,
  R2Bucket,
  WorkerVersionMetadata,
  SendEmail,
  AiSearchInstance,
} from "@cloudflare/workers-types";
import type { VisitsBinding } from "@repo/visits/runtime";
import * as Context from "effect/Context";
import * as Predicate from "effect/Predicate";
import type * as Redacted from "effect/Redacted";

import type { Host as ObjectHost } from "./shell.ts";

/** What a deployment gives to the Runtime Worker. Its other text bindings are settings. */
export interface Bound {
  /** The site's object, which has its database and runs everything that Pakshi does. */
  readonly OBJECT: DurableObjectNamespace;
  readonly BACKUPS?: { create(): Promise<void | WorkflowInstance> };
  readonly FILES: R2Bucket;
  readonly IMAGES: ImagesBinding;
  /** On Pakshi Cloud, where the files for its keys are. Elsewhere they are in `FILES`. */
  readonly DEPLOYERS?: Pick<R2Bucket, "head">;
  /** Workers AI. A local Runtime has none, so it looks only for words and listens to nothing. */
  readonly AI?: Ai;
  /** Cloudflare Browser Run, which makes the PDFs of invoices. */
  readonly BROWSER?: BrowserRun;
  /** The private instance for this site environment. */
  readonly AI_SEARCH?: AiSearchInstance;
  /** Private service bound to this environment. Only the service can query Basin. */
  readonly VISITS?: VisitsBinding;
  readonly VISITS_SITE?: string;
  /** How many jobs a site on Pakshi Cloud may start in a minute. */
  readonly JOBS_A_MINUTE?: string;
  /** How long a site on Pakshi Cloud may let the AI listen to recordings. */
  readonly HOURS_HEARD_A_DAY?: string;
  /** How many codes for signing in Pakshi Cloud sends for a site in a day. */
  readonly CODES_A_DAY?: string;
  /** Cloudflare Email Service. */
  readonly EMAIL?: SendEmail;
  /** Each says `fromPakshi`, so that the site runs what the Runtime asks for. */
  readonly SITE: Fetcher;
  /** "true" if the owner deploys the site by themselves, so that nobody says which release is live. */
  readonly FOLLOWS_SITE?: string;
  /** On Pakshi Cloud, the site that a deployment tests before visitors get it. */
  readonly CANDIDATE?: Fetcher;
  /** Studio's files. The simulation in `pakshi/testing` has none. */
  readonly ASSETS?: Fetcher;
  /** Where the owner wanted the site's object. Only the shell reads it. */
  readonly LOCATION_HINT?: DurableObjectLocationHint;
  /** The version of this Worker, with its settings. A local Runtime has none. */
  readonly VERSION?: WorkerVersionMetadata;
  /** The local Worker and installed modules, which have no deployment version. */
  readonly PAKSHI_VERSION?: string;
  /** The main address of the site, such as "https://millstreet.example". */
  readonly SITE_ADDRESS: string;
  /** The address of this Worker, where staff open Studio. No request to the site says it. */
  readonly STUDIO_ADDRESS: string;
  /** "preview" on a dedicated hosted preview, "true" in local development and tests. */
  readonly SIMULATED?: string;
}

declare global {
  /** The deployed Worker omits developer routes and clock controls. */
  const LOCAL_BUILD: boolean;
}

export function modeOf({ SIMULATED }: Bound) {
  if (SIMULATED === "preview") return "preview";
  if (LOCAL_BUILD && SIMULATED === "true") return "local";
  return "live";
}

/** The versions of the Runtime that the site's object has, as this one sees them. */
export class Versions extends Context.Service<
  Versions,
  {
    /** This one: Pakshi's version with a hash of the Runtime's files. */
    readonly own: string;
    readonly all: readonly string[];
    /** The one that visitors get. */
    readonly live: () => string;
    readonly switchTo: (version: string) => void;
    /** The version of a release, or `null` if it isn't there any more. */
    readonly versionOf: (release: number) => string | null;
    /** Gives this one to a release that it has prepared. `known` are all that Pakshi keeps. */
    readonly prepare: (release: number, known: readonly number[]) => void;
    /** Makes this one live, together with a release. */
    readonly activate: (release: number) => void;
  }
>()("@repo/runtime/Versions") {}

/** What only the object itself can do with its database. */
export class SiteObject extends Context.Service<
  SiteObject,
  Pick<ObjectHost<Bound>, "storage" | "goTo" | "renewKey" | "resting"> & {
    readonly key: Redacted.Redacted;
  }
>()("@repo/runtime/SiteObject") {}

/** The bindings, for the code that runs inside the site's object. */
export class Bindings extends Context.Service<Bindings, Bound>()("@repo/runtime/Bindings") {}

/** Secrets are text. `Settings` only looks up the names that a module asks for. */
export const settingValues = (bound: Bound) =>
  Object.fromEntries(
    Object.entries(bound).flatMap(([name, value]) =>
      Predicate.isString(value) ? [[name, value]] : [],
    ),
  );
