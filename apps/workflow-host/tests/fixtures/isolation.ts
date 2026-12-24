import type { WorkflowRun } from "@repo/workflow-protocol";
import type { WorkflowBindings } from "@repo/workflow-protocol/definition";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";

export class SiteWorkflow extends WorkflowEntrypoint<WorkflowBindings, WorkflowRun> {
  override run({ payload }: WorkflowEvent<WorkflowRun>, step: WorkflowStep) {
    return step.do("Check isolation", async () => {
      const reaches = (run: WorkflowRun) =>
        this.env.RUNTIME.workflowInput(run).then(
          () => true,
          () => false,
        );
      const outbound = await fetch("https://example.invalid/").then(
        () => true,
        () => false,
      );
      return {
        own: await reaches(payload),
        foreign: await reaches({ ...payload, environment: "club-other" }),
        outbound,
        bindings: Object.keys(this.env),
      };
    });
  }
}
