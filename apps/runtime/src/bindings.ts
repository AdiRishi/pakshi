import type {
  Ai,
  D1Database,
  Fetcher,
  ImagesBinding,
  R2Bucket,
  SendEmail,
  Vectorize,
  WorkerVersionMetadata,
} from "@cloudflare/workers-types";
import type { JobQueue } from "@repo/runtime/host";
import { env } from "cloudflare:workers";
import * as Predicate from "effect/Predicate";

/** What a deployment gives to the Runtime Worker. Its other text bindings are settings. */
export interface Bindings {
  readonly DB: D1Database;
  readonly FILES: R2Bucket;
  readonly IMAGES: ImagesBinding;
  /** A local Runtime keeps its jobs in the database instead. */
  readonly JOBS?: JobQueue;
  /** The word index of a site with a search. */
  readonly SEARCH?: D1Database;
  /** Workers AI. A local Runtime has none, so it looks only for words and listens to nothing. */
  readonly AI?: Ai;
  /** Vectorize, on a site with a search. */
  readonly VECTORS?: Vectorize;
  /** How long a site on Pakshi Cloud may let the AI listen to recordings. */
  readonly HOURS_HEARD_A_DAY?: string;
  /** Cloudflare Email Service. */
  readonly EMAIL?: SendEmail;
  readonly SITE: Fetcher;
  /** On Pakshi Cloud, the site that a deployment tests before visitors get it. */
  readonly CANDIDATE?: Fetcher;
  /** Studio's files. The simulation in `pakshi/testing` has none. */
  readonly STUDIO?: Fetcher;
  /** The main address of the site, such as "https://millstreet.example". */
  readonly SITE_ADDRESS: string;
  /** The address of this Worker, where staff open Studio. No request to the site says it. */
  readonly STUDIO_ADDRESS: string;
  /** The site and the Runtime both have it, and nobody else. */
  readonly PAKSHI_SECRET: string;
  /** Signs what lasts, such as sessions. A deployment makes it once and never changes it. */
  readonly PAKSHI_KEY: string;
  /** The version of this Worker. A local Runtime has none. */
  readonly VERSION?: WorkerVersionMetadata;
  /** Pakshi's version, with a hash of this Worker's code. */
  readonly PAKSHI_VERSION: string;
  /** "true" on a developer's computer and in tests. Nothing then leaves the computer. */
  readonly SIMULATED?: string;
}

// SAFETY: A deployment and local development both set these, and nothing else starts this Worker.
export const bindings = env as Bindings;

/** Secrets are text. `Settings` only looks up the names that a module asks for. */
export const settingValues = Object.fromEntries(
  Object.entries(bindings).flatMap(([name, value]) =>
    Predicate.isString(value) ? [[name, value]] : [],
  ),
);
