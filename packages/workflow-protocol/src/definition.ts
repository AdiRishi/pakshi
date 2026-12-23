import type { CloudflareWorkersModule as Workers } from "@cloudflare/workers-types";
import type { Json, ModuleBinding } from "@repo/protocol";
import { createClient, type Client, type SiteConfig } from "@repo/sdk-client";

import { workflowInstanceId } from "./identity.ts";
import type { WorkflowRun, WorkflowRuntime } from "./protocol.ts";

export interface WorkflowBindings {
  readonly RUNTIME: WorkflowRuntime;
}

interface Definition<Config extends SiteConfig<ModuleBinding>, Input> {
  readonly site: Config;
  readonly input: { parse(value: Json): Input };
  run(context: {
    readonly input: Input;
    readonly step: Workers.WorkflowStep;
    readonly site: Client<Config>;
  }): Promise<Json | void>;
}

type WorkflowClass = abstract new (...args: never[]) => Workers.WorkflowEntrypoint;
export type WorkflowDefinition = (base: typeof Workers.WorkflowEntrypoint) => WorkflowClass;

export function defineWorkflow<Config extends SiteConfig<ModuleBinding>, Input>(
  definition: Definition<Config, Input>,
): WorkflowDefinition;
export function defineWorkflow<Input>(definition: Definition<SiteConfig<ModuleBinding>, Input>) {
  return (base: typeof Workers.WorkflowEntrypoint) =>
    class SiteWorkflow extends base<WorkflowBindings, WorkflowRun> {
      override async run(event: Workers.WorkflowEvent<WorkflowRun>, step: Workers.WorkflowStep) {
        const run = event.payload;
        if (event.instanceId !== workflowInstanceId(run))
          throw new Error("Invalid workflow identity.");
        // Replays run this method again, so an unrecorded read could end a waiting run.
        const saved = await step.do("Load input", async () =>
          JSON.stringify(await this.env.RUNTIME.workflowInput(run)),
        );
        const input = definition.input.parse(JSON.parse(saved));
        const site = createClient(definition.site, {
          invoke: (request) => this.env.RUNTIME.workflowInvoke(run, request),
        });
        return definition.run({ input, step, site });
      }
    };
}

export function workflowEntry(path: string) {
  return `import { WorkflowEntrypoint } from "cloudflare:workers";
import create from ${JSON.stringify(path)};
export const SiteWorkflow = create(WorkflowEntrypoint);`;
}
