import type { ModuleBinding } from "@repo/protocol";
import {
  revisionSchema,
  workflowBindingName,
  type ManagedWorkflowHost,
  type WorkflowRevision,
  type WorkflowRun,
} from "@repo/workflow-protocol";
import {
  InvalidWorkflow,
  makeWorkflowRuns,
  WorkflowConflict,
  WorkflowInUse,
  WorkflowUnavailable,
  type WorkflowReport,
} from "@repo/workflow-protocol/runtime";
import { standaloneWorkflows } from "@repo/workflow-protocol/worker";
import { z } from "zod";

export interface WorkflowBindings {
  readonly DB: D1Database;
  readonly WORKFLOW_ENVIRONMENT?: string;
  readonly WORKFLOW_HOST?: ManagedWorkflowHost;
  readonly WORKFLOW_REVISIONS?: readonly WorkflowRevision[];
  readonly [name: `WF_${string}`]: Workflow<WorkflowRun> | undefined;
}

const selection = z.strictObject({
  deployment: z.int().positive(),
  active: z.array(revisionSchema),
});

const notFound = () => new Response("Workflow not found.", { status: 404 });

function result(report: WorkflowReport | null) {
  return report ? Response.json(report) : notFound();
}

export function workflowService(env: WorkflowBindings, sdk: ModuleBinding) {
  if (!env.WORKFLOW_ENVIRONMENT) return;
  const { WORKFLOW_ENVIRONMENT: environment, WORKFLOW_HOST: managed } = env;
  const bindings = (env.WORKFLOW_REVISIONS ?? []).flatMap((pin) => {
    const binding = env[workflowBindingName(pin)];
    return binding ? [{ ...pin, binding }] : [];
  });
  const sdks = new Map([["modules-v2", sdk]]);
  const runs = makeWorkflowRuns({
    db: env.DB,
    environment,
    host: managed ?? standaloneWorkflows(bindings),
    sdks,
  });

  async function select(request: Request, activate: boolean) {
    const { active, deployment } = selection.parse(await request.json());
    const required = await runs.requiredRevisions();
    const pins = [...active, ...required];
    const supported = pins.every((pin) => sdks.has(pin.sdk));
    const available = managed
      ? await managed.verify(environment, pins)
      : pins.every((pin) =>
          bindings.some(
            (b) => b.name === pin.name && b.revision === pin.revision && b.sdk === pin.sdk,
          ),
        );
    if (!supported || !available)
      return new Response("Keep the code and SDK of each open workflow.", { status: 409 });
    if (activate) await runs.activate(active, required, deployment);
    return new Response(String(deployment));
  }

  async function route(request: Request, operator: boolean) {
    const { method } = request;
    const { pathname } = new URL(request.url);
    if (operator) {
      if (pathname === "/workflow-catalogue" && method === "GET")
        return Response.json(await runs.catalogue());
      if (pathname === "/workflow-catalogue/verify" && method === "POST")
        return select(request, false);
      if (pathname === "/workflow-catalogue/activate" && method === "POST")
        return select(request, true);
      if (pathname === "/workflow-catalogue/recover" && method === "POST") {
        await runs.recover();
        return new Response(null, { status: 204 });
      }
    }
    if (pathname === "/workflows" && method === "POST")
      return result(await runs.start(await request.json()));
    const [, resource, id, action, extra] = pathname.split("/");
    if (resource !== "workflows" || !id || extra !== undefined) return notFound();
    if (method === "GET" && !action) return result(await runs.inspect(id));
    if (method === "POST" && action === "signals")
      return result(await runs.signal(id, await request.json()));
    return notFound();
  }

  async function handle(request: Request, operator: boolean) {
    try {
      return await route(request, operator);
    } catch (error) {
      if (error instanceof WorkflowUnavailable) return notFound();
      if (error instanceof WorkflowConflict || error instanceof WorkflowInUse)
        return new Response(error.message, { status: 409 });
      if (
        error instanceof SyntaxError ||
        error instanceof InvalidWorkflow ||
        error instanceof z.ZodError
      )
        return new Response("Invalid workflow request.", { status: 400 });
      throw error;
    }
  }

  return { ...runs, handle };
}
