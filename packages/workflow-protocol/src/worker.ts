import type { Json, ModuleBinding } from "@repo/protocol";
import { createClient, type Client, type SiteConfig } from "@repo/sdk-client";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";

import {
  MissingWorkflowBinding,
  workflowInstanceId,
  type WorkflowHost,
  type WorkflowRevision,
  type WorkflowRun,
  type WorkflowRuntime,
  type WorkflowStatus,
} from "./protocol.ts";

export interface WorkflowBindings {
  readonly RUNTIME: WorkflowRuntime;
}

interface Definition<Config extends SiteConfig<ModuleBinding>, Input> {
  readonly site: Config;
  readonly input: { parse(value: Json): Input };
  run(context: {
    readonly input: Input;
    readonly step: WorkflowStep;
    readonly site: Client<Config>;
  }): Promise<Json | void>;
}

export function defineWorkflow<Config extends SiteConfig<ModuleBinding>, Input>(
  definition: Definition<Config, Input>,
): typeof WorkflowEntrypoint<WorkflowBindings, WorkflowRun>;
export function defineWorkflow<Input>(definition: Definition<SiteConfig<ModuleBinding>, Input>) {
  return class SiteWorkflow extends WorkflowEntrypoint<WorkflowBindings, WorkflowRun> {
    override async run(event: WorkflowEvent<WorkflowRun>, step: WorkflowStep) {
      const run = event.payload;
      if (event.instanceId !== workflowInstanceId(run))
        throw new Error("Invalid workflow identity.");
      const input = definition.input.parse(await this.env.RUNTIME.workflowInput(run));
      const site = createClient(definition.site, {
        invoke: (request) => this.env.RUNTIME.workflowInvoke(run, request),
      });
      return definition.run({ input, step, site });
    }
  };
}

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
      return describe(await instance.status());
    },
    async send(run, signal) {
      const instance = await binding(run).get(workflowInstanceId(run));
      await instance.sendEvent(signal);
    },
  };
}

export function standaloneWorkflows(
  retained: readonly (WorkflowRevision & { readonly binding: Workflow<WorkflowRun> })[],
) {
  return cloudflareWorkflows(({ name, revision, sdk }) => {
    const entry = retained.find(
      (pin) => pin.name === name && pin.revision === revision && pin.sdk === sdk,
    );
    if (!entry) throw new MissingWorkflowBinding("The retained workflow binding is missing.");
    return entry.binding;
  });
}
