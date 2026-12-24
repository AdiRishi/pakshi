import {
  readSetting,
  siteSettingName,
  type Credentials,
  type Json,
  type ModuleBinding,
  type SiteCall,
  type SiteSettings,
} from "@repo/protocol";
import { connect } from "@repo/sdk-client";

import type { Client, SiteConfig, WorkflowRun } from "./site.js";

export { serveFile, type AssetsBinding } from "./files.js";
export type { ModuleBinding as RuntimeBinding, SiteCall } from "@repo/protocol";

/** The Site Worker's `env`. It also holds a secret for each of the site's settings. */
export interface SiteBindings {
  readonly PAKSHI: ModuleBinding;
  readonly PAKSHI_RELEASE?: string;
}

function settingValue(env: SiteBindings, name: string) {
  // SAFETY: A binding with this prefix is a secret, and Cloudflare gives a secret as text.
  const values = env as SiteBindings & Readonly<Record<string, string | undefined>>;
  const value = values[siteSettingName(name)];
  if (value === undefined)
    throw new Error(
      `${name} has no value in this Worker. Check that cloudflare.config.ts lists ${siteSettingName(name)} and that it is set. On managed hosting, workflows cannot read settings, so use ${name} in a job or an event instead.`,
    );
  return value;
}

function settingsClient(settings: SiteSettings, env: SiteBindings) {
  // Hidden from enumeration, so that logging or serialising the client leaves the values out.
  return Object.defineProperties(
    {},
    Object.fromEntries(
      Object.entries(settings).map(([name, type]) => [
        name,
        { get: () => readSetting(name, type, settingValue(env, name)) },
      ]),
    ),
  );
}

/**
 * Creates the site's client for one request. Pass the Worker's `env` and the visitor's
 * credentials to identify them.
 */
export function createClient<const Config extends SiteConfig>(
  { modules, workflows, settings }: Config,
  env: SiteBindings,
  credentials?: Credentials,
): Client<Config> {
  const { PAKSHI: binding } = env;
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
    settings: settingsClient(settings, env),
    url: () => connect(binding, "site").invoke<string>("url", null),
    limit: (name: string) =>
      connect(binding, "limits", credentials).invoke<boolean>("allow", { name }),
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
  env: SiteBindings,
  { handler, input, release }: SiteCall,
): Promise<Json> {
  if (release && release !== env.PAKSHI_RELEASE) throw new Error("The site's release changed.");
  const callback = config.callbacks.find((entry) => entry.handler === handler);
  if (!callback) throw new Error(`This release has no ${handler} handler.`);
  const site: object = createClient(config, env);
  // SAFETY: `defineSite` only accepts callbacks written for this site's client.
  return callback.run(site as never, input, config);
}
