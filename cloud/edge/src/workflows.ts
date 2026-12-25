import type { Json } from "@repo/definition";
import {
  RpcTarget,
  WorkerEntrypoint,
  type WorkflowEvent,
  WorkflowEntrypoint,
  type WorkflowStep,
} from "cloudflare:workers";

import type { Bindings, SiteWorker } from "./bindings.ts";
import type { ProjectProps } from "./contract.ts";
import { checkRate, siteOf } from "./projects.ts";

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
    await checkRate(this.env, project, "workflows");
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

/** A Worker in a dispatch namespace can't have a workflow, so this one runs those of all projects. */
export class ProjectWorkflow extends WorkflowEntrypoint<Bindings, ProjectRun> {
  override run({ payload }: Readonly<WorkflowEvent<ProjectRun>>, step: WorkflowStep) {
    const { project, id } = payload;
    // SAFETY: The build gives this method to every site's Worker.
    const site = siteOf(this.env.SITES, project) as Fetcher & SiteWorker;
    return site.runWorkflow({ instanceId: id, payload: payload.payload }, step);
  }
}
