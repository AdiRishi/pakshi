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
import { openWorkflows, workflowsAMinute } from "./limits.ts";
import { directory, isPreviewName, offlineAnswer, type ProjectProps } from "./names.ts";
import { previewIsOpen, siteOf } from "./project-workers.ts";
import { usageOf } from "./usage.ts";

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

async function countStarts(env: Bindings, props: WorkflowProps, ids: readonly string[]) {
  const { project } = props;
  if (isPreviewName(project) && !(await previewIsOpen(env, project)))
    throw new Error("This preview has ended.");
  const usage = usageOf(env, allowance(props));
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
export class Workflows extends WorkerEntrypoint<Bindings, WorkflowProps> {
  async createBatch({
    instances,
  }: {
    readonly instances: readonly { readonly id: string; readonly params: Json }[];
  }) {
    const { project } = this.ctx.props;
    await countStarts(
      this.env,
      this.ctx.props,
      instances.map(({ id }) => idOf(project, id)),
    );
    const { errors } = await this.env.WORKFLOWS.createBatch({
      instances: instances.map(({ id, params }) => ({
        id: idOf(project, id),
        params: { ...this.ctx.props, id, payload: params },
      })),
    });
    return { errors: errors.map(({ code, message }) => ({ code, message })) };
  }

  async get(id: string) {
    const { project } = this.ctx.props;
    const run = await this.env.WORKFLOWS.get(idOf(project, id));
    return new Run(run, () => countStarts(this.env, this.ctx.props, [run.id]));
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
  const usage = usageOf(env, allowance(payload));
  for (;;) {
    const state = await stateOf(env, project);
    if (state === "deleted") {
      await usage.endRun(instanceId);
      return;
    }
    if (state !== "offline") {
      await usage.keepRun(instanceId);
      try {
        // SAFETY: The build gives this method to every site's Worker, and so does the placeholder.
        const answer = await work((await siteOf(env, state, project)) as Fetcher & SiteWorker);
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
