import type { MailService, WorkflowService } from "@repo/cloud-contract/limits";
import type { TrafficProfile } from "@repo/cloud-contract/traffic";
import type { Json } from "@repo/definition/wire";
import type { WorkflowStep } from "cloudflare:workers";

import type { ProjectProps, offlineAnswer } from "./names.ts";
import type { Usage } from "./usage.ts";
import type { PreviewSteps, ProjectRun } from "./workflows.ts";

export interface Bindings {
  readonly TRAFFIC: TrafficProfile;
  readonly LIVE_BURST: RateLimit;
  readonly PREVIEW_BURST: RateLimit;
  readonly BURST_REPORTS: RateLimit;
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
  /** The bucket with all builds. The edge checks deployment keys and preview expiry there. */
  readonly BUILDS: R2Bucket;
  readonly BACKUPS: Workflow<ProjectProps>;
  readonly WORKFLOWS: Workflow<ProjectRun>;
  readonly EMAIL: SendEmail;
  readonly MAIL: MailService;
  readonly WORKFLOW_USAGE: WorkflowService;
  readonly USAGE: DurableObjectNamespace<Usage>;
  /** Projects are at `<name>.<domain>` and Studio at `<name>--studio.<domain>`. */
  readonly SITES_DOMAIN: string;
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
    step: WorkflowStep | PreviewSteps,
  ) => Promise<typeof offlineAnswer | void>;
}
