import type { Json } from "@repo/definition/wire";
import type { WorkflowStep } from "cloudflare:workers";

import type { ProjectProps, offlineAnswer } from "./names.ts";
import type { Usage } from "./usage.ts";
import type { ProjectRun } from "./workflows.ts";

export interface Bindings {
  /** The name of the installation, which starts the names of all scripts. */
  readonly INSTALLATION: string;
  /** `scriptNames` says what a project's script is called in each of these three. */
  readonly SITES: DispatchNamespace;
  readonly RUNTIMES: DispatchNamespace;
  /** What a deployment tests before anybody else gets it. */
  readonly SITE_CANDIDATES: DispatchNamespace;
  /** Builds that somebody looks at and visitors don't get. A script has the name in its address. */
  readonly PREVIEWS: DispatchNamespace;
  /** Read and written with `directory`. */
  readonly DIRECTORY: KVNamespace;
  /** The bucket with all builds. The edge only looks for the files of keys there. */
  readonly BUILDS: R2Bucket;
  readonly BACKUPS: Workflow<ProjectProps>;
  readonly WORKFLOWS: Workflow<ProjectRun>;
  readonly EMAIL: SendEmail;
  readonly USAGE: DurableObjectNamespace<Usage>;
  /** Projects are at `<name>.<domain>`. */
  readonly SITES_DOMAIN: string;
  /** Their staff are at `<name>.<domain>`, on another domain than any site. */
  readonly STUDIO_DOMAIN: string;
  /** Every project sends from `<name>@<domain>`. Cloudflare Email Service has to know the domain. */
  readonly EMAIL_DOMAIN: string;
}

/**
 * What a site's Worker has beside `fetch`: see `packages/local/src/vite.ts`, and `placeholder.ts` in
 * `cloud/projects` for a site that isn't online.
 */
export interface SiteWorker {
  readonly runWorkflow: (
    event: { readonly instanceId: string; readonly payload: Json },
    step: WorkflowStep,
  ) => Promise<typeof offlineAnswer | void>;
}
