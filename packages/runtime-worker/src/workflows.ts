import type { ModuleBinding } from "@repo/protocol";
import type { StaffBindings } from "@repo/staff-api";
import {
  sameWorkflowRevision,
  workflowBindingName,
  workflowRevisions,
  workflowSelectionSchema,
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

import { currentRelease } from "./release.ts";

export interface WorkflowBindings extends Pick<
  StaffBindings,
  "DB" | "WORKFLOW_ENVIRONMENT" | "STAFF_ORIGIN"
> {
  readonly WORKFLOW_HOST?: ManagedWorkflowHost;
  readonly WORKFLOW_REVISIONS?: readonly WorkflowRevision[];
  readonly [name: `WF_${string}`]: Workflow<WorkflowRun> | undefined;
}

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
    const { active, deployment } = workflowSelectionSchema.parse(await request.json());
    if (activate && env.STAFF_ORIGIN) {
      const release = await currentRelease(env.DB);
      if (release?.status !== "active" || release.deployment !== deployment)
        return new Response("Confirm the site release first.", { status: 409 });
    }
    const current = await runs.selection();
    if (
      current.deployment > deployment ||
      (current.deployment === deployment &&
        JSON.stringify(current.active) !== JSON.stringify(active))
    )
      return new Response("Workflow release changed.", { status: 409 });
    if (activate && current.deployment === deployment) return new Response(String(deployment));
    const required = await runs.requiredRevisions();
    const pins = [...active, ...required];
    const supported = pins.every((pin) => sdks.has(pin.sdk));
    const available = managed
      ? await managed.verify(
          environment,
          pins,
          request.headers.get("X-Pakshi-Workflow-Runtime") ?? undefined,
        )
      : pins.every((pin) => bindings.some((entry) => sameWorkflowRevision(entry, pin)));
    if (!supported || !available)
      return new Response("Keep the code and SDK of each open workflow.", { status: 409 });
    if (activate) await runs.activate(active, required, deployment);
    return new Response(String(deployment));
  }

  async function route(request: Request, operator: boolean) {
    const { method } = request;
    const { pathname, searchParams } = new URL(request.url);
    if (operator) {
      if (pathname === "/workflow-catalogue" && method === "GET")
        return Response.json({
          ...(await runs.selection()),
          required: await runs.requiredRevisions(),
          bindings: workflowRevisions(bindings),
        });
      if (pathname === "/workflow-catalogue/verify" && method === "POST")
        return select(request, false);
      if (pathname === "/workflow-catalogue/activate" && method === "POST")
        return select(request, true);
      if (pathname === "/workflow-catalogue/recover" && method === "POST") {
        await runs.recover();
        return new Response(null, { status: 204 });
      }
    }
    if (pathname === "/workflows" && method === "POST") {
      const deployment = managed
        ? z.coerce
            .number()
            .int()
            .positive()
            .parse(request.headers.get("X-Pakshi-Workflow-Deployment"))
        : env.STAFF_ORIGIN
          ? (await currentRelease(env.DB))?.deployment
          : undefined;
      return result(await runs.start(await request.json(), deployment));
    }
    if (pathname === "/workflows" && method === "GET")
      return Response.json(await runs.list(Object.fromEntries(searchParams)));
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
