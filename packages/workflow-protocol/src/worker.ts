import { z } from "zod";

import {
  MissingWorkflowBinding,
  sameWorkflowRevision,
  workflowInstanceId,
  type WorkflowHost,
  type WorkflowRevision,
  type WorkflowRun,
  type WorkflowStatus,
} from "./protocol.ts";

function describe({ status, error }: InstanceStatus): WorkflowStatus {
  switch (status) {
    case "unknown":
      throw new Error("The Workflow instance status is unknown.");
    case "rollingBack":
      return "running";
    case "waitingForPause":
      return "paused";
    case "errored":
      // Dynamic Worker RPC serializes the timeout name into the message.
      if (
        error?.name === "WorkflowTimeoutError" ||
        error?.message.startsWith("WorkflowTimeoutError:")
      )
        return "timed_out";
      if (error?.name === "WorkflowCodeMissing") return "missing_code";
      return "errored";
    default:
      return status;
  }
}

/** Cloudflare forgets an ended instance after its retention period, so it can be gone already. */
export async function deleteInstance(workflow: Pick<Workflow, "get">, run: WorkflowRun) {
  try {
    const instance = await workflow.get(workflowInstanceId(run));
    await instance.delete();
  } catch (error) {
    if (!String(error).includes("instance.not_found")) throw error;
  }
}

export function cloudflareWorkflows(
  binding: (run: WorkflowRun) => Pick<Workflow<WorkflowRun>, "create" | "get">,
): WorkflowHost {
  return {
    async create(run) {
      const workflow = binding(run);
      const id = workflowInstanceId(run);
      try {
        await workflow.create({ id, params: run });
      } catch {
        // A lost create reply and a duplicate start both leave the same instance.
        describe(await (await workflow.get(id)).status());
      }
    },
    async status(run) {
      const instance = await binding(run).get(workflowInstanceId(run));
      const result = await instance.status();
      const status = describe(result);
      if (status !== "complete") return { status };
      const output = z.json().safeParse(result.output);
      return output.success ? { status, output: output.data } : { status };
    },
    async send(run, signal) {
      const instance = await binding(run).get(workflowInstanceId(run));
      await instance.sendEvent(signal);
    },
    delete: (run) => deleteInstance(binding(run), run),
  };
}

export function standaloneWorkflows(
  retained: readonly (WorkflowRevision & { readonly binding: Workflow<WorkflowRun> })[],
) {
  return cloudflareWorkflows((run) => {
    const entry = retained.find((pin) => sameWorkflowRevision(pin, run));
    if (!entry) throw new MissingWorkflowBinding("The retained workflow binding is missing.");
    return entry.binding;
  });
}
