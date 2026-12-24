import {
  createDynamicWorkflowEntrypoint,
  wrapWorkflowBinding,
  type WorkflowRunner,
} from "@cloudflare/dynamic-workflows";
import { runtimeName, targetSchema, type Target } from "@repo/domains";
import type { ModuleCall } from "@repo/protocol";
import {
  revisionSchema,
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
  readonly LOADER: WorkerLoader;
  readonly WORKFLOWS: Workflow;
  readonly WORKFLOW_CODE: R2Bucket;
  readonly LIMITS: { cpuMs: number; subRequests: number };
}

const destination = targetSchema.extend({ runtimeAttempt: z.uuidv4().optional() });
const target = z.discriminatedUnion("environment", [
  destination.extend({ environment: z.literal("production") }).strict(),
  destination.extend({ environment: z.literal("preview"), expiresAt: z.int().positive() }).strict(),
]);
const route = z.strictObject({ target, run: workflowRunSchema });
type Route = z.infer<typeof route>;

function checkDestination(env: Bindings, target: Route["target"], environment: string) {
  if (
    target.environment !== env.ENVIRONMENT ||
    environment !== runtimeName(target) ||
    (target.environment === "preview" && target.expiresAt <= Date.now())
  )
    throw new Error("Invalid workflow destination.");
}

function check(env: Bindings, route: Route) {
  checkDestination(env, route.target, route.run.environment);
  return route;
}

function matchesCode(file: R2Object | null, run: WorkflowRevision) {
  const sha256 = file?.checksums.sha256;
  return sha256 !== undefined && new Uint8Array(sha256).toHex() === run.revision;
}

export default class ManagedWorkflows
  extends WorkerEntrypoint<Bindings>
  implements ManagedWorkflowHost
{
  async verify(environment: string, revisions: readonly WorkflowRevision[], runtime?: string) {
    const props = target.parse(this.ctx.props);
    checkDestination(this.env, props, environment);
    if (runtime && runtimeName(props, props.runtimeAttempt) !== runtime) return false;
    for (const pin of z.array(revisionSchema).parse(revisions)) {
      const key = workflowCodeKey({ environment, revision: pin.revision });
      if (!matchesCode(await this.env.WORKFLOW_CODE.head(key), pin)) return false;
    }
    return true;
  }

  #host() {
    return cloudflareWorkflows((run) => {
      const props = route.parse({ target: this.ctx.props, run });
      return wrapWorkflowBinding(check(this.env, props));
    });
  }

  create(run: WorkflowRun) {
    return this.#host().create(run);
  }

  async status(run: WorkflowRun): Promise<WorkflowProgress> {
    const progress = await this.#host().status(run);
    if (terminalStatuses.has(progress.status)) return progress;
    // A warm isolate can resume without loading its code again.
    if (matchesCode(await this.env.WORKFLOW_CODE.head(workflowCodeKey(run)), run)) return progress;
    const instance = await this.env.WORKFLOWS.get(workflowInstanceId(run));
    await instance.terminate();
    return { status: "missing_code" };
  }

  send(run: WorkflowRun, event: WorkflowSignal) {
    return this.#host().send(run, event);
  }

  delete(run: WorkflowRun) {
    const { run: checked } = check(this.env, route.parse({ target: this.ctx.props, run }));
    // The wrapped binding offers no deletion.
    return deleteInstance(this.env.WORKFLOWS, checked);
  }
}

export class WorkflowSdk extends WorkerEntrypoint<Bindings, Route> implements WorkflowRuntime {
  async #connection(run: WorkflowRun) {
    const { target, run: pinned } = check(this.env, this.ctx.props);
    if (pinned.id !== run.id || pinned.environment !== run.environment) {
      throw new Error("Invalid workflow identity.");
    }
    if (!matchesCode(await this.env.WORKFLOW_CODE.head(workflowCodeKey(pinned)), pinned)) {
      throw new WorkflowCodeMissing("Workflow code withdrawn.");
    }
    return { runtime: this.env.RUNTIMES.get(runtimeName(target, target.runtimeAttempt)), pinned };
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
      if (!file || !matchesCode(file, run))
        throw new WorkflowCodeMissing("Missing or mismatched workflow code.");
      return await file.text();
    } catch (error) {
      if (attempt === 4 || error instanceof WorkflowCodeMissing) throw error;
      await scheduler.wait(attempt * 500);
    }
  }
}

type SiteWorkflow = WorkerEntrypoint & WorkflowRunner<WorkflowRun>;

export const DynamicWorkflow = createDynamicWorkflowEntrypoint<Bindings, WorkflowRun>(
  async ({ metadata, ctx, env }) => {
    const props = check(env, route.parse(metadata));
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
