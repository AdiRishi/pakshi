import type { WorkflowRun } from "./protocol.ts";

export function workflowInstanceId({ environment, id }: Pick<WorkflowRun, "environment" | "id">) {
  return `${environment}-${id}`;
}
