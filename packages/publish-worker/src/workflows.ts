import { createHash } from "node:crypto";

import {
  workflowBindingName,
  workflowRevisions,
  type WorkflowRevision,
} from "@repo/workflow-protocol";
import * as Schema from "effect/Schema";

import { cloudflare, CloudflareError, json, type CloudflareAuth } from "./api.ts";

const registration = Schema.is(
  Schema.Struct({
    name: Schema.String,
    class_name: Schema.String,
    script_name: Schema.String,
    script_deleted: Schema.optionalKey(Schema.Boolean),
  }),
);

export function workflowWorkerName(runtime: string, revision: string) {
  const id = createHash("sha256")
    .update(JSON.stringify([runtime, revision]))
    .digest("hex");
  return "pakshi-wf-" + id.slice(0, 40);
}

export function workflowBindings(runtime: string, revisions: readonly WorkflowRevision[]) {
  const workers = new Map(revisions.map((pin) => [pin.revision, pin]));
  return [
    { name: "WORKFLOW_ENVIRONMENT", type: "plain_text", text: runtime },
    { name: "WORKFLOW_REVISIONS", type: "json", json: workflowRevisions(revisions) },
    ...[...workers.values()].map((pin) => {
      const worker = workflowWorkerName(runtime, pin.revision);
      return {
        name: workflowBindingName(pin),
        type: "workflow",
        script_name: worker,
        workflow_name: worker,
      };
    }),
  ];
}

export function isWorkflowBinding(name: string) {
  return (
    name === "WORKFLOW_ENVIRONMENT" ||
    name === "WORKFLOW_REVISIONS" ||
    /^WF_[a-f0-9]{64}$/u.test(name)
  );
}

interface Registration {
  name: string;
  className: "SiteWorkflow" | "DynamicWorkflow";
  mode: "install" | "retain" | "update";
}

export async function registerWorkflow(
  auth: CloudflareAuth,
  { name, className, mode }: Registration,
) {
  const path = "/workflows/" + encodeURIComponent(name);
  async function registered() {
    const result = await cloudflare(auth, path);
    if (
      !registration(result) ||
      result.name !== name ||
      result.class_name !== className ||
      result.script_name !== name ||
      result.script_deleted
    )
      throw new Error(`Workflow ${name} does not belong to the expected Worker and class.`);
  }
  try {
    await registered();
    if (mode !== "update") return;
  } catch (error) {
    if (!(error instanceof CloudflareError && error.status === 404 && error.codes.includes(10200)))
      throw error;
    if (mode === "retain") throw new Error(`The retained Workflow ${name} is missing.`);
  }
  await cloudflare(auth, path, json("PUT", { script_name: name, class_name: className }));
  await registered();
}
