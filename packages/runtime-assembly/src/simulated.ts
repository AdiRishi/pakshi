import { randomBytes, randomUUID } from "node:crypto";

import { deadLetterQueue, jobRetries } from "@repo/jobs";
import type { RuntimeConfig } from "@repo/module-plan";
import * as Schema from "effect/Schema";
import { Miniflare, type MiniflareWorkerConfig } from "miniflare";

const jobQueue = "pakshi-jobs";

interface Settings {
  token: string;
  runId: string;
  siteOrigin: string;
  publicUrl?: string | undefined;
  site?: string | undefined;
  moduleSecret: string;
  staffSecret?: string;
}

export function simulatedWorker(
  contents: string,
  config: RuntimeConfig,
  settings: Settings,
): MiniflareWorkerConfig {
  const { token, runId, siteOrigin, site, staffSecret, moduleSecret } = settings;
  return {
    name: "pakshi-runtime",
    triggers: [
      {
        type: "queue",
        name: jobQueue,
        maxBatchTimeout: 0,
        maxRetries: jobRetries,
        deadLetterQueue: deadLetterQueue(jobQueue),
      },
      { type: "queue", name: deadLetterQueue(jobQueue), maxBatchTimeout: 0 },
    ],
    compatibilityFlags: ["nodejs_compat"],
    compatibilityDate: "2026-12-01",
    manifest: {
      mainModule: "runtime.mjs",
      modulesRoot: process.cwd(),
      modules: { "runtime.mjs": { type: "esm", contents } },
    },
    env: {
      DB: { type: "d1", id: "site" },
      JOBS: { type: "queue", name: jobQueue },
      ...(site && { SITE: { type: "worker", worker: site } }),
      FILES: { type: "r2", name: "files" },
      IMAGES: { type: "images" },
      LIMITER: { type: "rate-limit", namespace: "limits", simple: { limit: 20, period: 60 } },
      PUBLIC_URL: { type: "text", value: settings.publicUrl ?? "http://127.0.0.1/" },
      MODE: { type: "text", value: "simulated" },
      CONFIG: { type: "json", value: Schema.decodeUnknownSync(Schema.MutableJson)(config) },
      SITE_ORIGIN: { type: "text", value: siteOrigin },
      MODULE_SECRET: { type: "text", value: moduleSecret },
      RUN_ID: { type: "text", value: runId },
      ...(staffSecret && {
        STAFF_PROJECT: { type: "text", value: "local" },
        STAFF_SECRET: { type: "text", value: staffSecret },
      }),
      STAFF_TOKEN: { type: "text", value: token },
    },
  };
}

export async function initializeRuntime(
  runtime: Miniflare,
  token: string,
  runId: string,
  target?: string,
) {
  const worker = await runtime.getWorker(target);
  const response = await worker.fetch("http://127.0.0.1/initialize", {
    method: "POST",
    headers: { authorization: "Bearer " + token },
  });
  const result = await response.text();
  if (response.status === 400) throw new Error(result);
  if (!response.ok || result !== runId) throw new Error("Failed to initialize the local Runtime.");
}

/** What the operator has set up for a Runtime that is about to be uploaded. */
export interface Providers {
  readonly mode: "production" | "simulated";
  readonly settings: Readonly<Record<string, string>>;
}

const readNames = Schema.decodeUnknownSync(Schema.Array(Schema.String));

/** Runs the assembled Runtime on this machine, where it can reach nothing else. */
async function withRuntime<A>(
  contents: string,
  config: RuntimeConfig,
  bindings: MiniflareWorkerConfig["env"],
  use: (runtime: Miniflare, token: string, runId: string) => Promise<A>,
) {
  const token = randomUUID();
  const runId = randomUUID();
  const worker = simulatedWorker(contents, config, {
    token,
    runId,
    siteOrigin: "https://site.invalid",
    moduleSecret: randomBytes(32).toString("hex"),
  });
  Object.assign((worker.env ??= {}), bindings);
  const runtime = new Miniflare({
    cf: false,
    enableDevRegistry: false,
    host: "127.0.0.1",
    port: 0,
    workers: [
      {
        config: worker,
        dev: {
          outboundService: {
            type: "fetcher",
            handler() {
              throw new Error("No outbound requests during deployment checks.");
            },
          },
        },
      },
    ],
  });
  try {
    return await use(runtime, token, runId);
  } finally {
    await runtime.dispose();
  }
}

/** Asks the modules in this Runtime how the names of their Runtime-only settings start. */
export function runtimeOnlySettings(contents: string, config: RuntimeConfig) {
  return withRuntime(contents, config, {}, async (runtime, token) => {
    const worker = await runtime.getWorker();
    const response = await worker.fetch("http://127.0.0.1/runtime-only-settings", {
      headers: { authorization: "Bearer " + token },
    });
    if (!response.ok) throw new Error("The Runtime did not name its Runtime-only settings.");
    return readNames(await response.json());
  });
}

/**
 * Prepares this release once with its real settings, so a mistake stops the deployment here.
 * `saved` names the settings that only the live Runtime has, so they cannot be read here.
 */
export function checkRuntime(
  contents: string,
  config: RuntimeConfig,
  { mode, settings }: Providers,
  saved: readonly string[] = [],
) {
  const bindings = {
    MODE: { type: "text", value: mode },
    SAVED_SETTINGS: { type: "json", value: [...saved] },
    ...(mode === "production" && { EMAIL: { type: "send-email" } }),
    ...Object.fromEntries(
      Object.entries(settings).map(([name, value]) => [name, { type: "text", value }]),
    ),
  } satisfies MiniflareWorkerConfig["env"];
  return withRuntime(contents, config, bindings, async (runtime, token, runId) => {
    await initializeRuntime(runtime, token, runId);
    const worker = await runtime.getWorker();
    const response = await worker.fetch("http://127.0.0.1/schema/prepare", {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      body: JSON.stringify(config),
    });
    if (!response.ok) throw new Error(await response.text());
  });
}
