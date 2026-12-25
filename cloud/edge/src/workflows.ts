import type { Json } from "@repo/definition";
import {
  RpcTarget,
  WorkerEntrypoint,
  type WorkflowEvent,
  WorkflowEntrypoint,
  type WorkflowStep,
} from "cloudflare:workers";

import type { Bindings, SiteWorker } from "./bindings.ts";
import { openWorkflows, workflowsAMinute } from "./limits.ts";
import { directory, type ProjectProps } from "./names.ts";
import { siteOf } from "./project-workers.ts";
import { usageOf } from "./usage.ts";

export interface ProjectRun {
  readonly project: string;
  /** As the site knows it. */
  readonly id: string;
  readonly payload: Json;
}

/** No name of a project has an underscore, so a site can't name a run of another project. */
const idOf = (project: string, id: string) => `${project}_${id}`;

class Run extends RpcTarget {
  readonly #run: WorkflowInstance;

  constructor(run: WorkflowInstance) {
    super();
    this.#run = run;
  }

  restart(options: WorkflowInstanceRestartOptions) {
    return this.#run.restart(options);
  }
}

/** Cloudflare Workflows as a project's site knows it. */
export class Workflows extends WorkerEntrypoint<Bindings, ProjectProps> {
  async createBatch({
    instances,
  }: {
    readonly instances: readonly { readonly id: string; readonly params: Json }[];
  }) {
    const { project } = this.ctx.props;
    const usage = usageOf(this.env, project);
    const limit = { most: workflowsAMinute, seconds: 60 };
    if (!(await usage.take("workflows", instances.length, limit)))
      throw new Error(`${project} has started its ${workflowsAMinute} runs for this minute.`);
    if (!(await usage.openRuns(instances.map(({ id }) => idOf(project, id)))))
      throw new Error(`${project} has ${openWorkflows} runs of workflows that haven't ended.`);
    const { errors } = await this.env.WORKFLOWS.createBatch({
      instances: instances.map(({ id, params }) => ({
        id: idOf(project, id),
        params: { project, id, payload: params },
      })),
    });
    return { errors: errors.map(({ code, message }) => ({ code, message })) };
  }

  async get(id: string) {
    return new Run(await this.env.WORKFLOWS.get(idOf(this.ctx.props.project, id)));
  }
}

type Running = Pick<Bindings, "SITES" | "DIRECTORY" | "USAGE">;

/** What the edge itself does with a run. */
type Sleeper = Pick<WorkflowStep, "sleep">;

/**
 * Waits while the site isn't online. The project can come back as it was, and then this run goes on.
 * Gives `false` once the project is deleted.
 */
async function waitForSite(
  { DIRECTORY }: Running,
  project: string,
  startedAt: Date,
  step: Sleeper,
) {
  while ((await DIRECTORY.get(directory.project(project))) === null) {
    if ((await DIRECTORY.get(directory.gone(project))) !== null) return false;
    const now = Date.now();
    // The clock of a new project starts a moment after its site. A run can have 10,000 steps, and a
    // site can be offline for months.
    const isNew = now - startedAt.getTime() < 60 * 60_000;
    // Cloudflare runs this from the top after each sleep. A new name keeps it from counting an
    // earlier sleep again.
    await step.sleep(`pakshi: offline at ${now}`, isNew ? "1 minute" : "1 hour");
  }
  return true;
}

/** Lets a site do its part of a run, `work`, once the site is online. */
export async function runForProject(
  env: Running,
  { payload: { project }, instanceId, timestamp }: Readonly<WorkflowEvent<ProjectRun>>,
  step: Sleeper,
  work: (site: SiteWorker) => Promise<void>,
) {
  if (!(await waitForSite(env, project, timestamp, step))) return;
  const usage = usageOf(env, project);
  await usage.keepRun(instanceId);
  try {
    // SAFETY: The build gives this method to every site's Worker.
    await work(siteOf(env.SITES, project) as Fetcher & SiteWorker);
  } finally {
    await usage.endRun(instanceId);
  }
}

/** A Worker in a dispatch namespace can't have a workflow, so this one runs those of all projects. */
export class ProjectWorkflow extends WorkflowEntrypoint<Bindings, ProjectRun> {
  override run(event: Readonly<WorkflowEvent<ProjectRun>>, step: WorkflowStep) {
    const { id, payload } = event.payload;
    return runForProject(this.env, event, step, (site) =>
      site.runWorkflow({ instanceId: id, payload }, step),
    );
  }
}
