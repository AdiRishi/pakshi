import type { Credentials, Json, ModuleBinding, SiteCall } from "@repo/protocol";
import { connect } from "@repo/sdk-client";

import type { Client, SiteConfig, WorkflowRun } from "./site.js";

export type { ModuleBinding as RuntimeBinding, SiteCall } from "@repo/protocol";

interface WorkerBindings {
  readonly PAKSHI: ModuleBinding;
  readonly PAKSHI_RELEASE?: string;
}

/** Creates the site's client for one request. Pass the visitor's credentials to identify them. */
export function createClient<const Config extends SiteConfig>(
  { modules, workflows }: Config,
  binding: ModuleBinding,
  credentials?: Credentials,
): Client<Config> {
  const runs = connect(binding, "workflows");
  const client = {
    ...Object.fromEntries(
      Object.entries(modules).map(([name, module]) => [
        name,
        module.client(connect(binding, module.id, credentials)),
      ]),
    ),
    workflows: Object.fromEntries(
      workflows.map((name) => [
        name,
        {
          start: (key: string, input: Json) =>
            runs.invoke<WorkflowRun>("start", { name, key, input }),
          signal: (id: string, type: string, payload: Json) =>
            runs.invoke<WorkflowRun | null>("signal", { id, type, payload }),
          status: (id: string) => runs.invoke<WorkflowRun | null>("status", { id }),
        },
      ]),
    ),
  };
  // SAFETY: `defineSite` typed the same modules, collections and workflows this reads.
  return client as never;
}

/** Remembers a browser that has not signed in. Keep the credential in a private cookie. */
export function issueGuest(binding: ModuleBinding, credential?: string) {
  return connect(binding, "guests").invoke<string>("issue", { credential: credential ?? null });
}

/** Runs the job, hook or staff action that the Runtime asks for. */
export async function runSiteCall(
  config: SiteConfig,
  env: WorkerBindings,
  { handler, input, release }: SiteCall,
): Promise<Json> {
  if (release && release !== env.PAKSHI_RELEASE) throw new Error("The site's release changed.");
  const callback = config.callbacks.find((entry) => entry.handler === handler);
  if (!callback) throw new Error(`This release has no ${handler} handler.`);
  const site: object = createClient(config, env.PAKSHI);
  // SAFETY: `defineSite` only accepts callbacks written for this site's client.
  return callback.run(site as never, input, config.collections);
}
