import type { Json } from "@repo/definition/wire";
import {
  RpcTarget,
  WorkerEntrypoint,
  type WorkflowEvent,
  WorkflowEntrypoint,
  type WorkflowStep,
} from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";

import type { Bindings, SiteWorker } from "./bindings.ts";
import { directory, isPreviewName, offlineAnswer, type ProjectProps } from "./names.ts";
import { previewIsOpen, siteOf } from "./project-workers.ts";
import { ended, usageOf } from "./usage.ts";

interface WorkflowProps extends ProjectProps {
  /** A project's previews share one allowance, separate from production. */
  readonly previewOf?: string;
}

export interface ProjectRun extends WorkflowProps {
  /** As the site knows it. */
  readonly id: string;
  readonly payload: Json;
}

/** Preview names use 35 characters. The separator and the SDK's 64 hex digits fill the 100 allowed. */
const idOf = (project: string, id: string) => `${project}_${id}`;

const allowance = ({ project, previewOf }: WorkflowProps) =>
  previewOf ? `previews:${previewOf}` : project;

class Run extends RpcTarget {
  readonly #run: WorkflowInstance;
  readonly #restarted: () => Promise<boolean>;
  readonly #restart: (options: WorkflowInstanceRestartOptions) => Promise<void>;

  constructor(
    run: WorkflowInstance,
    restarted: () => Promise<boolean>,
    restart: (options: WorkflowInstanceRestartOptions) => Promise<void>,
  ) {
    super();
    this.#run = run;
    this.#restarted = restarted;
    this.#restart = restart;
  }

  async status() {
    const { status } = await this.#run.status();
    if (ended.has(status) || status === "unknown") return { status };
    return { status, restarted: await this.#restarted() };
  }

  async restart(options: WorkflowInstanceRestartOptions) {
    await this.#restart(options);
  }
}

/** Cloudflare Workflows as a project's site knows it. */
export class Workflows extends WorkerEntrypoint<Bindings, WorkflowProps> {
  async createBatch({
    instances,
  }: {
    readonly instances: readonly { readonly id: string; readonly params: Json }[];
  }) {
    const usage = usageOf(this.env, allowance(this.ctx.props));
    const errors = [];
    for (const { id, params } of instances)
      errors.push(...(await usage.submit({ ...this.ctx.props, id, payload: params })));
    return { errors };
  }

  async get(id: string) {
    const { project } = this.ctx.props;
    const instance = idOf(project, id);
    const run = await this.env.WORKFLOWS.get(instance);
    const usage = usageOf(this.env, allowance(this.ctx.props));
    return new Run(
      run,
      () => usage.restarted(instance),
      async (restart) => {
        await usage.submit({ ...this.ctx.props, id, restart });
      },
    );
  }
}

type Running = Pick<
  Bindings,
  "INSTALLATION" | "SITES" | "PREVIEWS" | "BUILDS" | "DIRECTORY" | "USAGE" | "TRAFFIC"
>;

/** What the edge itself does with a run. */
type Sleeper = Pick<WorkflowStep, "sleep">;

async function stateOf(env: Running, project: string) {
  if (isPreviewName(project)) return (await previewIsOpen(env, project)) ? "PREVIEWS" : "deleted";
  const { DIRECTORY } = env;
  if ((await DIRECTORY.get(directory.online(project))) !== null) return "SITES";
  return (await DIRECTORY.get(directory.gone(project))) === null ? "offline" : "deleted";
}

/**
 * Lets a site do its part of a run, `work`. While the site isn't online the run waits, because the
 * project can come back as it was. It ends once the project is deleted.
 */
export async function runForProject(
  env: Running,
  { payload, instanceId, timestamp }: Readonly<WorkflowEvent<ProjectRun>>,
  step: Sleeper,
  work: (site: SiteWorker) => ReturnType<SiteWorker["runWorkflow"]>,
) {
  const { project } = payload;
  // A cleanup outage must not turn completed work into a failed workflow. Usage also checks status by ID.
  const finish = () =>
    usageOf(env, allowance(payload))
      .endRun(instanceId)
      .catch(() => undefined);
  for (;;) {
    const state = await stateOf(env, project);
    if (state === "deleted") {
      await finish();
      return;
    }
    if (state !== "offline") {
      // SAFETY: The build gives this method to every site's Worker, and so does the placeholder.
      const answer = await work((await siteOf(env, state, project)) as Fetcher & SiteWorker);
      // The directory can be a minute behind.
      if (answer !== offlineAnswer) {
        await finish();
        return;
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

/** A wait can resume inside the same invocation, without another dispatch through the edge. */
export class PreviewSteps extends RpcTarget {
  readonly #step: WorkflowStep;
  readonly #open: () => Promise<boolean>;

  constructor(step: WorkflowStep, open: () => Promise<boolean>) {
    super();
    this.#step = step;
    this.#open = open;
  }

  do(...[name, options, run]: Parameters<WorkflowStep["do"]>) {
    return this.#step.do(name, options, async (context) => {
      if (!(await this.#open())) throw new NonRetryableError("This preview has ended.");
      return run(context);
    });
  }

  sleep(...args: Parameters<WorkflowStep["sleep"]>) {
    return this.#step.sleep(...args);
  }

  sleepUntil(...args: Parameters<WorkflowStep["sleepUntil"]>) {
    return this.#step.sleepUntil(...args);
  }

  waitForEvent(...args: Parameters<WorkflowStep["waitForEvent"]>) {
    return this.#step.waitForEvent(...args);
  }
}

/** A Worker in a dispatch namespace can't have a workflow, so this one runs those of all projects. */
export class ProjectWorkflow extends WorkflowEntrypoint<Bindings, ProjectRun> {
  override run(event: Readonly<WorkflowEvent<ProjectRun>>, step: WorkflowStep) {
    const { project, id, payload } = event.payload;
    const run = { instanceId: id, payload };
    return runForProject(this.env, event, step, async (site) => {
      if (!isPreviewName(project)) return site.runWorkflow(run, step);
      const open = () => previewIsOpen(this.env, project);
      try {
        return await site.runWorkflow(run, new PreviewSteps(step, open));
      } catch (error) {
        if (await open()) throw error;
      }
    });
  }
}
