import type { Json } from "@repo/definition/wire";
import {
  RpcTarget,
  WorkerEntrypoint,
  type WorkflowEvent,
  WorkflowEntrypoint,
  type WorkflowStep,
} from "cloudflare:workers";

import type { Bindings, SiteWorker } from "./bindings.ts";
import { openWorkflows, workflowsAMinute } from "./limits.ts";
import { directory, offlineAnswer, type ProjectProps } from "./names.ts";
import { siteOf } from "./project-workers.ts";
import { type Counting, usageOf } from "./usage.ts";

export interface ProjectRun {
  readonly project: string;
  /** As the site knows it. */
  readonly id: string;
  readonly payload: Json;
}

/** No name of a project has an underscore, so a site can't name a run of another project. */
const idOf = (project: string, id: string) => `${project}_${id}`;

/** Refuses to start runs, also again, if the project has too many. `ids` are those of the edge. */
async function countStarts(env: Counting, project: string, ids: readonly string[]) {
  const usage = usageOf(env, project);
  const limit = { most: workflowsAMinute, seconds: 60 };
  if ((await usage.take("workflows", ids.length, limit)) !== null)
    throw new Error(`${project} has started its ${workflowsAMinute} runs for this minute.`);
  if (!(await usage.openRuns(ids)))
    throw new Error(`${project} has ${openWorkflows} runs of workflows that haven't ended.`);
}

class Run extends RpcTarget {
  readonly #run: WorkflowInstance;
  readonly #count: () => Promise<void>;

  constructor(run: WorkflowInstance, count: () => Promise<void>) {
    super();
    this.#run = run;
    this.#count = count;
  }

  async status() {
    const { status } = await this.#run.status();
    return { status };
  }

  async restart(options: WorkflowInstanceRestartOptions) {
    await this.#count();
    await this.#run.restart(options);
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
    await countStarts(
      this.env,
      project,
      instances.map(({ id }) => idOf(project, id)),
    );
    const { errors } = await this.env.WORKFLOWS.createBatch({
      instances: instances.map(({ id, params }) => ({
        id: idOf(project, id),
        params: { project, id, payload: params },
      })),
    });
    return { errors: errors.map(({ code, message }) => ({ code, message })) };
  }

  async get(id: string) {
    const { project } = this.ctx.props;
    const run = await this.env.WORKFLOWS.get(idOf(project, id));
    return new Run(run, () => countStarts(this.env, project, [run.id]));
  }
}

type Running = Pick<Bindings, "INSTALLATION" | "SITES" | "DIRECTORY" | "USAGE">;

/** What the edge itself does with a run. */
type Sleeper = Pick<WorkflowStep, "sleep">;

async function stateOf({ DIRECTORY }: Running, project: string) {
  if ((await DIRECTORY.get(directory.online(project))) !== null) return "online";
  return (await DIRECTORY.get(directory.gone(project))) === null ? "offline" : "deleted";
}

/**
 * Lets a site do its part of a run, `work`. While the site isn't online the run waits, because the
 * project can come back as it was. It ends once the project is deleted.
 */
export async function runForProject(
  env: Running,
  { payload: { project }, instanceId, timestamp }: Readonly<WorkflowEvent<ProjectRun>>,
  step: Sleeper,
  work: (site: SiteWorker) => ReturnType<SiteWorker["runWorkflow"]>,
) {
  const usage = usageOf(env, project);
  for (;;) {
    const state = await stateOf(env, project);
    if (state === "deleted") return;
    if (state === "online") {
      await usage.keepRun(instanceId);
      try {
        // SAFETY: The build gives this method to every site's Worker, and so does the placeholder.
        const answer = await work(siteOf(env, "SITES", project) as Fetcher & SiteWorker);
        // The directory can be a minute behind.
        if (answer !== offlineAnswer) return;
      } finally {
        await usage.endRun(instanceId);
      }
    }
    const now = Date.now();
    // A new project counts as online a moment after its site is there. A run can have 10,000 steps, and a
    // site can be offline for months.
    const isNew = now - timestamp.getTime() < 60 * 60_000;
    // Cloudflare runs this from the top after each sleep. A new name keeps it from counting an
    // earlier sleep again.
    await step.sleep(`pakshi: offline at ${now}`, isNew ? "1 minute" : "1 hour");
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
