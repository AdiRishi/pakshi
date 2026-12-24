import { defineModule, group, InvalidInput, operation, screen } from "@pakshi/runtime";
import type { ModuleBinding } from "@repo/protocol";
import { activity, type ModuleEntry } from "@repo/runtime-context";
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
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { z } from "zod";

import { currentDeployment } from "./deployments.ts";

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

export function workflowService(
  env: WorkflowBindings,
  connect: (release: string | undefined) => ModuleBinding,
  /** The caller's deployment. A start is refused while another one owns the workflow code. */
  deployment?: number,
) {
  if (!env.WORKFLOW_ENVIRONMENT) return;
  const { WORKFLOW_ENVIRONMENT: environment, WORKFLOW_HOST: managed } = env;
  const bindings = (env.WORKFLOW_REVISIONS ?? []).flatMap((pin) => {
    const binding = env[workflowBindingName(pin)];
    return binding ? [{ ...pin, binding }] : [];
  });
  const sdks = new Set(["modules-v2"]);
  const runs = makeWorkflowRuns({
    db: env.DB,
    environment,
    host: managed ?? standaloneWorkflows(bindings),
    sdks,
    connect,
  });

  async function select(request: Request, activate: boolean) {
    const selected = workflowSelectionSchema.parse(await request.json());
    const { active, deployment } = selected;
    let { release } = selected;
    if (activate && env.STAFF_ORIGIN) {
      const current = await currentDeployment(env.DB);
      if (current?.status !== "active" || current.number !== deployment)
        return new Response("Confirm the site release first.", { status: 409 });
      ({ release } = current);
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
    if (activate) await runs.activate(active, required, { deployment, release });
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
      const current = env.STAFF_ORIGIN ? await currentDeployment(env.DB) : null;
      return result(await runs.start(await request.json(), deployment ?? current?.number));
    }
    if (pathname === "/workflows" && method === "GET")
      return Response.json(await runs.list(Object.fromEntries(searchParams)));
    const [, resource, id, action, extra] = pathname.split("/");
    if (resource !== "workflows" || !id || extra !== undefined) return notFound();
    if (method === "GET" && !action) return result(await runs.inspect(id));
    if (method === "POST" && action === "delete")
      return (await runs.remove(id)) ? new Response(null, { status: 204 }) : notFound();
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

const Started = Schema.Struct({ id: Schema.String, status: Schema.String });

/** Lets the site start and signal its own workflows. A run keeps the release that started it. */
export function workflowModules(
  env: WorkflowBindings,
  {
    deployment,
    listed,
  }: {
    readonly deployment: number | undefined;
    /** Whether Studio offers the runs. */
    readonly listed: boolean;
  },
): ModuleEntry[] {
  const service = workflowService(env, () => {
    throw new WorkflowUnavailable();
  });
  if (!service) return [];
  const report = (run: () => Promise<WorkflowReport | null>) =>
    Effect.tryPromise({
      try: async () => {
        const found = await run();
        return found && { id: found.id, status: found.status };
      },
      catch: (error) =>
        error instanceof WorkflowConflict ||
        error instanceof InvalidWorkflow ||
        error instanceof WorkflowUnavailable
          ? new InvalidInput({ message: error.message })
          : new Error(error instanceof Error ? error.message : String(error)),
    });
  const module = defineModule({
    name: "workflows",
    options: Schema.Struct({}),
    ...(listed && {
      permissions: {
        manage: {
          label: { en: "Manage workflows", fr: "Gérer les processus" },
          help: {
            en: "Start workflows, check their status and send decisions.",
            fr: "Lancer les processus, suivre leur état et transmettre les décisions.",
          },
        },
      },
    }),
    make: () =>
      Effect.succeed({
        studio: listed
          ? [
              group("activity", activity, [
                screen("/activity/workflows", {
                  label: { en: "Workflows", fr: "Processus" },
                  permission: "manage",
                }),
              ]),
            ]
          : [],
        site: {
          start: operation(
            Schema.Struct({ name: Schema.String, key: Schema.String, input: Schema.Json }),
            Schema.NullOr(Started),
            (input) => report(() => service.start(input, deployment)),
          ),
          signal: operation(
            Schema.Struct({ id: Schema.String, type: Schema.String, payload: Schema.Json }),
            Schema.NullOr(Started),
            ({ id, type, payload }) => report(() => service.signal(id, { type, payload })),
          ),
          status: operation(
            Schema.Struct({ id: Schema.String }),
            Schema.NullOr(Started),
            ({ id }) => report(() => service.inspect(id)),
          ),
        },
        prepare: () =>
          Effect.succeed(
            Effect.tryPromise({
              try: () => service.initialize(),
              catch: (error) => new Error(String(error)),
            }),
          ),
      }),
  });
  return [{ module, options: {} }];
}
