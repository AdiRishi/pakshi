import type { Json } from "@repo/definition";
import type { WorkflowStep } from "cloudflare:workers";

import type { EmailCount } from "./email.ts";
import type { ProjectMessage } from "./jobs.ts";
import type { ProjectRun } from "./workflows.ts";

export interface Bindings {
  /** A script has the name of its project in each of these four. */
  readonly SITES: DispatchNamespace;
  readonly RUNTIMES: DispatchNamespace;
  /** What a deployment tests before anybody else gets it. */
  readonly SITE_CANDIDATES: DispatchNamespace;
  readonly RUNTIME_CANDIDATES: DispatchNamespace;
  /** Read and written with `directory`. */
  readonly DIRECTORY: KVNamespace;
  readonly JOBS: Queue<ProjectMessage>;
  /** How often one project may give something to a queue or a workflow. */
  readonly STARTS: RateLimit;
  readonly WORKFLOWS: Workflow<ProjectRun>;
  readonly EMAIL: SendEmail;
  readonly EMAIL_COUNTS: DurableObjectNamespace<EmailCount>;
  /** Projects are at `<name>.<domain>`. */
  readonly SITES_DOMAIN: string;
  /** Their staff are at `<name>.<domain>`, on another domain than any site. */
  readonly STUDIO_DOMAIN: string;
  /** Every project sends from it, under its own name. */
  readonly EMAIL_ADDRESS: string;
  readonly EMAILS_A_DAY: number;
}

/** What a site's Worker has beside `fetch`: see `packages/local/src/vite.ts`. */
export interface SiteWorker {
  readonly runWorkflow: (
    event: { readonly instanceId: string; readonly payload: Json },
    step: WorkflowStep,
  ) => Promise<void>;
}
