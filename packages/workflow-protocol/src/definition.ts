import type { CloudflareWorkersModule as Workers } from "@cloudflare/workers-types";
import type { Json, ModuleBinding } from "@repo/protocol";

import { workflowInstanceId } from "./identity.ts";
import type { WorkflowRun, WorkflowRuntime } from "./protocol.ts";

export interface WorkflowBindings {
  readonly RUNTIME: WorkflowRuntime;
}

export interface WorkflowContext<Site, Input> {
  readonly input: Input;
  readonly step: Workers.WorkflowStep;
  readonly site: Site;
}

interface Definition<Site, Input> {
  /** Connects the run to the release that started it. */
  readonly connect: (binding: ModuleBinding, env: WorkflowBindings) => Site;
  readonly input: { parse(value: Json): Input };
  readonly run: (context: WorkflowContext<Site, Input>) => Promise<Json | void>;
}

type WorkflowClass = abstract new (...args: never[]) => Workers.WorkflowEntrypoint;
export type WorkflowDefinition = (base: typeof Workers.WorkflowEntrypoint) => WorkflowClass;

export function createWorkflow<Site, Input>({
  connect,
  input: schema,
  run: execute,
}: Definition<Site, Input>): WorkflowDefinition {
  return (base) =>
    class SiteWorkflow extends base<WorkflowBindings, WorkflowRun> {
      override async run(event: Workers.WorkflowEvent<WorkflowRun>, step: Workers.WorkflowStep) {
        const run = event.payload;
        if (event.instanceId !== workflowInstanceId(run))
          throw new Error("Invalid workflow identity.");
        // Replays run this method again, so an unrecorded read could end a waiting run.
        const saved = await step.do("Load input", async () =>
          JSON.stringify(await this.env.RUNTIME.workflowInput(run)),
        );
        const { RUNTIME } = this.env;
        const site = connect(
          {
            invoke: (call) => RUNTIME.workflowInvoke(run, call),
            request: (module, request) => RUNTIME.workflowRequest(run, module, request),
          },
          this.env,
        );
        return execute({ input: schema.parse(JSON.parse(saved)), step, site });
      }
    };
}

export function workflowEntry(path: string) {
  return `import { WorkflowEntrypoint } from "cloudflare:workers";
import create from ${JSON.stringify(path)};
export const SiteWorkflow = create(WorkflowEntrypoint);`;
}
