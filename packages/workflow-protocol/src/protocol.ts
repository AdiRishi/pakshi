import type { Json, ModuleRequest } from "@repo/protocol";
import { z } from "zod";

export const environmentSchema = z.string().regex(/^[a-z0-9_][a-z0-9_-]{0,62}$/u);

export const revisionSchema = z.strictObject({
  name: z.string().min(1).max(128),
  revision: z.string().regex(/^[0-9a-f]{64}$/u),
  sdk: z.string().min(1).max(128),
});
export type WorkflowRevision = z.infer<typeof revisionSchema>;

export const workflowRunSchema = revisionSchema.extend({
  environment: environmentSchema,
  id: z.uuidv4(),
});
export type WorkflowRun = z.infer<typeof workflowRunSchema>;

export interface WorkflowSignal {
  readonly type: string;
  readonly payload: Json;
}

const terminal = ["complete", "terminated", "errored", "timed_out", "missing_code"] as const;
export type WorkflowStatus =
  | "queued"
  | "running"
  | "waiting"
  | "paused"
  | (typeof terminal)[number];
export const terminalStatuses: ReadonlySet<"pending" | WorkflowStatus> = new Set(terminal);

export class MissingWorkflowBinding extends Error {}

export function workflowInstanceId({ environment, id }: Pick<WorkflowRun, "environment" | "id">) {
  return `${environment}-${id}`;
}

export function workflowCodeKey({
  environment,
  revision,
}: Pick<WorkflowRun, "environment" | "revision">) {
  return `workflows/${environment}/${revision}.mjs`;
}

export interface WorkflowHost {
  create(run: WorkflowRun): Promise<void>;
  status(run: WorkflowRun): Promise<WorkflowStatus>;
  send(run: WorkflowRun, signal: WorkflowSignal): Promise<void>;
}

export interface WorkflowRuntime {
  workflowInput(run: WorkflowRun): Promise<Json>;
  workflowInvoke(run: WorkflowRun, request: ModuleRequest): Promise<Json>;
}
