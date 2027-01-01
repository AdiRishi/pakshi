import type {
  Ai,
  BrowserRun,
  DurableObjectLocationHint,
  DurableObjectNamespace,
  Fetcher,
  ImagesBinding,
  R2Bucket,
  SendEmail,
  AiSearchInstance,
  WorkerVersionMetadata,
} from "@cloudflare/workers-types";
import type { VersionBinding } from "@repo/definition/hosting";
import type { AudioService, Verifier } from "@repo/module/runtime";
import type { HostedStorage, ReportingObservation } from "@repo/module/usage";
import type { VisitsBinding } from "@repo/visits/runtime";
import * as Context from "effect/Context";
import * as Predicate from "effect/Predicate";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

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
  readonly PAKSHI_TURNSTILE?: Verifier;
  readonly PAKSHI_WIDGET?: string;
  readonly PAKSHI_WIDGET_SECRET?: string;
  readonly PAKSHI_WIDGET_HOSTS?: string;
  readonly HOSTED_SEARCH?: {
    search(
      input: Parameters<AiSearchInstance["search"]>[0],
      deadline: number,
    ): Promise<Awaited<ReturnType<AiSearchInstance["search"]>> | null>;
  };
  /** Private service bound to this environment. Only the service can query Basin. */
  readonly VISITS?: VisitsBinding;
  readonly VISITS_SITE?: string;
  readonly HOSTED_STORAGE?: HostedStorage;
  readonly HOSTED_REPORTING?: {
    record(observations: readonly ReportingObservation[]): Promise<void>;
  };
  /** How many jobs a site on Pakshi Cloud may start in a minute. */
  readonly JOBS_A_MINUTE?: string;
  readonly HOSTED_AUDIO?: AudioService;
  /** How many codes for signing in Pakshi Cloud sends for a site in a day. */
  readonly CODES_A_DAY?: string;
  /** Cloudflare Email Service. Pakshi Cloud passes emails on, and says which address they get. */
  readonly EMAIL?: SendEmail & { readonly sender?: () => Promise<string> };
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
  readonly VERSION?: VersionBinding | WorkerVersionMetadata;
  /** The local Worker and installed modules, which have no deployment version. */
  readonly PAKSHI_VERSION?: string;
  /** The Cloudflare account into which a standalone site was deployed. */
  readonly PAKSHI_ACCOUNT?: string;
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

// Cloudflare can supply precision below milliseconds. Only the presence of an instant matters.
const isTimestamp = (value: string) => {
  try {
    Temporal.Instant.from(value);
    return true;
  } catch {
    return false;
  }
};

const workerMetadata = Schema.is(
  Schema.Struct({ id: Schema.NonEmptyString, tag: Schema.String, timestamp: Schema.String }),
);

export type DeploymentBindings = Pick<Bound, "VERSION" | "SIMULATED" | "DEPLOYERS" | "CANDIDATE">;

/** Only a standalone upload has native Worker metadata. Older hosted versions have just an ID. */
export function isStandalone(bound: DeploymentBindings) {
  const version = bound.VERSION;
  return (
    bound.SIMULATED === undefined &&
    !bound.DEPLOYERS &&
    !bound.CANDIDATE &&
    workerMetadata(version) &&
    !("search" in version) &&
    isTimestamp(version.timestamp)
  );
}

/** The versions of the Runtime that the site's object has, as this one sees them. */
export class Versions extends Context.Service<
  Versions,
  ObjectHost<Bound>["versions"] & { readonly own: string }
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
      name !== "PAKSHI_WIDGET_SECRET" && Predicate.isString(value) ? [[name, value]] : [],
    ),
  );
