import type { Json } from "@repo/protocol";
import {
  createWorkflow,
  type WorkflowContext,
  type WorkflowDefinition,
} from "@repo/workflow-protocol/definition";

import { createClient } from "./server.js";
import type { Client, SiteConfig } from "./site.js";

export type { WorkflowDefinition } from "@repo/workflow-protocol/definition";

/** Defines the code of a workflow that `defineSite` declares. */
export function defineWorkflow<const Config extends SiteConfig, Input>({
  site: config,
  input,
  run,
}: {
  /** The site's own configuration, so the workflow gets the whole client. */
  readonly site: Config;
  readonly input: { parse(value: Json): Input };
  readonly run: (context: WorkflowContext<Client<Config>, Input>) => Promise<Json | void>;
}): WorkflowDefinition {
  return createWorkflow({
    connect: (PAKSHI, env) => createClient(config, { ...env, PAKSHI }),
    input,
    run,
  });
}
