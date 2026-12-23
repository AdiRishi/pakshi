import type { WorkflowRun } from "@repo/workflow-protocol";
import type { WorkflowBindings } from "@repo/workflow-protocol/definition";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";

export class SiteWorkflow extends WorkflowEntrypoint<WorkflowBindings, WorkflowRun> {
  override run({ payload }: WorkflowEvent<WorkflowRun>, step: WorkflowStep) {
    return step.do("Check isolation", async () => {
      const input = await this.env.RUNTIME.workflowInput(payload);
      const foreign = await this.env.RUNTIME.workflowInput({
        ...payload,
        environment: "runtime-production-walks",
      }).then(
        () => true,
        () => false,
      );
      const outbound = await fetch("https://example.invalid/").then(
        () => true,
        () => false,
      );
      return { own: Boolean(input), foreign, outbound, bindings: Object.keys(this.env) };
    });
  }
}
