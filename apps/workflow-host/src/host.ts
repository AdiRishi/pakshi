import {
  createDynamicWorkflowEntrypoint,
  wrapWorkflowBinding,
  type WorkflowRunner,
} from "@cloudflare/dynamic-workflows";
import { projectSchema, routeKey, routeSchema, type Target } from "@repo/domains";
import type { ModuleCall } from "@repo/protocol";
import {
  terminalStatuses,
  workflowCodeKey,
  workflowInstanceId,
  workflowRunSchema,
  type WorkflowProgress,
  type ManagedWorkflowHost,
  type WorkflowRevision,
  type WorkflowRun,
  type WorkflowRuntime,
  type WorkflowSignal,
} from "@repo/workflow-protocol";
import { cloudflareWorkflows, deleteInstance } from "@repo/workflow-protocol/worker";
import { WorkerEntrypoint } from "cloudflare:workers";
import { z } from "zod";

declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import("./index.ts");
    }
  }
}

interface Bindings {
  readonly ENVIRONMENT: Target["environment"];
  readonly RUNTIMES: { get(runtime: string): WorkflowRuntime };
  readonly ROUTES: R2Bucket;
  readonly LOADER: WorkerLoader;
  readonly WORKFLOWS: Workflow;
  readonly WORKFLOW_CODE: R2Bucket;
  readonly LIMITS: { cpuMs: number; subRequests: number };
}

/** The project that a Runtime belongs to. Its deployment sets this. */
interface Project {
  readonly environment: string;
  readonly project: string;
}

/** Travels with a run, which can outlive the Runtime that started it. */
const destination = z.strictObject({ project: projectSchema, run: workflowRunSchema });
type Destination = z.infer<typeof destination>;

const unavailable = () => new Error("Invalid workflow destination.");

async function hasCode(
  { WORKFLOW_CODE }: Bindings,
  run: Pick<WorkflowRun, "environment" | "revision">,
) {
  return (await WORKFLOW_CODE.head(workflowCodeKey(run))) !== null;
}

/** The Runtime that visitors have now. It can run every release that an open run started with. */
async function liveRuntime({ ROUTES, RUNTIMES, ENVIRONMENT }: Bindings, project: string) {
  const saved = await ROUTES.get(routeKey(project));
  if (!saved) throw unavailable();
  const route = routeSchema.parse(await saved.json());
  if (
    route.environment !== ENVIRONMENT ||
    (route.environment === "preview" && route.expiresAt <= Date.now())
  )
    throw unavailable();
  return RUNTIMES.get(route.runtime);
}

export default class ManagedWorkflows
  extends WorkerEntrypoint<Bindings, Project>
  implements ManagedWorkflowHost
{
  #own<Item extends { readonly environment: string }>(item: Item) {
    if (item.environment !== this.ctx.props.environment) throw unavailable();
    return item;
  }

  async verify(environment: string, revisions: readonly WorkflowRevision[]) {
    this.#own({ environment });
    const found = await Promise.all(
      revisions.map(({ revision }) => hasCode(this.env, { environment, revision })),
    );
    return found.every(Boolean);
  }

  #host() {
    const { project } = this.ctx.props;
    return cloudflareWorkflows((run) => wrapWorkflowBinding({ project, run: this.#own(run) }));
  }

  create(run: WorkflowRun) {
    return this.#host().create(run);
  }

  async status(run: WorkflowRun): Promise<WorkflowProgress> {
    const progress = await this.#host().status(run);
    if (terminalStatuses.has(progress.status)) return progress;
    // A warm isolate can resume without loading its code again.
    if (await hasCode(this.env, run)) return progress;
    const instance = await this.env.WORKFLOWS.get(workflowInstanceId(run));
    await instance.terminate();
    return { status: "missing_code" };
  }

  send(run: WorkflowRun, event: WorkflowSignal) {
    return this.#host().send(run, event);
  }

  delete(run: WorkflowRun) {
    // The wrapped binding offers no deletion.
    return deleteInstance(this.env.WORKFLOWS, this.#own(run));
  }
}

export class WorkflowSdk
  extends WorkerEntrypoint<Bindings, Destination>
  implements WorkflowRuntime
{
  async #connection(run: WorkflowRun) {
    const { project, run: pinned } = this.ctx.props;
    if (pinned.id !== run.id || pinned.environment !== run.environment)
      throw new Error("Invalid workflow identity.");
    if (!(await hasCode(this.env, pinned)))
      throw new WorkflowCodeMissing("Workflow code withdrawn.");
    return { runtime: await liveRuntime(this.env, project), pinned };
  }

  async workflowInput(run: WorkflowRun) {
    const { runtime, pinned } = await this.#connection(run);
    return runtime.workflowInput(pinned);
  }

  async workflowInvoke(run: WorkflowRun, call: ModuleCall) {
    const { runtime, pinned } = await this.#connection(run);
    return runtime.workflowInvoke(pinned, call);
  }

  async workflowRequest(run: WorkflowRun, module: string, request: Request) {
    const { runtime, pinned } = await this.#connection(run);
    return runtime.workflowRequest(pinned, module, request);
  }
}

class WorkflowCodeMissing extends Error {
  override name = "WorkflowCodeMissing";
}

async function readCode(bucket: R2Bucket, run: WorkflowRun) {
  // This runs before any retried step, so one failed read would otherwise end the run.
  for (let attempt = 1; ; attempt++) {
    try {
      const file = await bucket.get(workflowCodeKey(run));
      const code = await file?.bytes();
      const digest = code && (await crypto.subtle.digest("SHA-256", code));
      if (!digest || new Uint8Array(digest).toHex() !== run.revision)
        throw new WorkflowCodeMissing("Missing or mismatched workflow code.");
      return new TextDecoder().decode(code);
    } catch (error) {
      if (attempt === 4 || error instanceof WorkflowCodeMissing) throw error;
      await scheduler.wait(attempt * 500);
    }
  }
}

type SiteWorkflow = WorkerEntrypoint & WorkflowRunner<WorkflowRun>;

export const DynamicWorkflow = createDynamicWorkflowEntrypoint<Bindings, WorkflowRun>(
  async ({ metadata, ctx, env }) => {
    const props = destination.parse(metadata);
    const code = await readCode(env.WORKFLOW_CODE, props.run);

    const worker = env.LOADER.load({
      compatibilityDate: "2026-12-01",
      mainModule: "workflow.js",
      modules: { "workflow.js": code },
      env: { RUNTIME: ctx.exports.WorkflowSdk({ props }) },
      globalOutbound: null,
      limits: env.LIMITS,
    });
    return worker.getEntrypoint<SiteWorkflow>("SiteWorkflow");
  },
);
