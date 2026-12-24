import { settingPrefix } from "@repo/protocol";
import type { ReleaseBuild } from "@repo/release-format";
import * as Schema from "effect/Schema";

import { cloudflare, type CloudflareAuth, script } from "./api.ts";
import { compatibility, configureWorker, ensureWorker, workerModule } from "./workers.ts";

export { releaseAssets } from "./assets.ts";
export { registerWorkflow } from "./workflows.ts";
export { cloudflare, type CloudflareAuth, CloudflareError, json } from "./api.ts";
export { activeDeployment, getSubdomain } from "./workers.ts";

export type WorkerBinding = { name: string } & (
  | { type: "workflow"; workflow_name: string; class_name: string }
  | { type: "worker_loader" }
  | { type: "dispatch_namespace"; namespace: string; outbound?: { worker: { service: string } } }
  | { type: "r2_bucket"; bucket_name: string }
  | { type: "service"; service: string }
  | { type: "plain_text" | "secret_text"; text: string }
  | { type: "json"; json: Schema.Json }
  | { type: "d1"; id: string }
);

interface TrustedWorker {
  readonly name: string;
  /** Marks the Worker, so that nothing takes over another installation's. */
  readonly owner: string;
  readonly source: string;
  readonly bindings: readonly WorkerBinding[];
  readonly workersDev?: boolean;
  readonly schedules?: readonly string[];
}

/** Uploads one of an installation's own Workers. */
export async function uploadWorker(auth: CloudflareAuth, worker: TrustedWorker) {
  const { name, owner, source, bindings, workersDev = false } = worker;
  await ensureWorker(auth, name, owner);
  const body = new FormData();
  body.set(
    "metadata",
    JSON.stringify({ main_module: workerModule, ...compatibility, bindings, tags: [owner] }),
  );
  body.set(
    workerModule,
    new Blob([source], { type: "application/javascript+module" }),
    workerModule,
  );
  await cloudflare(auth, script(worker), { method: "PUT", body });
  await configureWorker(auth, { ...worker, workersDev });
}

interface Providers {
  readonly mode: "production" | "simulated";
  /** The operator's settings for modules, by their full names. */
  readonly settings: Readonly<Record<string, string>>;
}

interface Configured extends Providers {
  readonly config: ReleaseBuild["config"];
}

/** The operator's settings for these modules. A simulated environment uses no real provider. */
export function moduleSettings({ mode, config, settings }: Configured) {
  const prefixes = (config.modules ?? []).map(({ id }) => settingPrefix(id));
  return Object.fromEntries(
    Object.entries(mode === "simulated" ? {} : settings)
      .filter(([name]) => prefixes.some((prefix) => name.startsWith(prefix)))
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/** The key of each count names its environment, so every Runtime can share a namespace. */
export const rateLimit = {
  namespaceId: "7725744",
  simple: { limit: 20, period: 60 },
} as const;
