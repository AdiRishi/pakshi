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
  siteAuthSecret?: string;
  staffSecret?: string;
}

export function simulatedWorker(
  contents: string,
  config: RuntimeConfig,
  settings: Settings,
): MiniflareWorkerConfig {
  const { token, runId, siteOrigin, site, staffSecret, siteAuthSecret } = settings;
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
      ...(siteAuthSecret && { SITE_AUTH_SECRET: { type: "text", value: siteAuthSecret } }),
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
  readonly authEmailFrom?: string | undefined;
  readonly settings: Readonly<Record<string, string>>;
}

/** Prepares this release once with its real settings, so a mistake stops the deployment here. */
export async function checkRuntime(
  contents: string,
  config: RuntimeConfig,
  { mode, authEmailFrom, settings }: Providers,
) {
  const token = randomUUID();
  const runId = randomUUID();
  const worker = simulatedWorker(contents, config, {
    token,
    runId,
    siteOrigin: "https://site.invalid",
    siteAuthSecret: randomBytes(32).toString("hex"),
  });
  Object.assign((worker.env ??= {}), {
    MODE: { type: "text", value: mode },
    ...(mode === "production" && { EMAIL: { type: "send-email" } }),
    ...(authEmailFrom && {
      AUTH_EMAIL: { type: "send-email" },
      AUTH_EMAIL_FROM: { type: "text", value: authEmailFrom },
    }),
    ...Object.fromEntries(
      Object.entries(settings).map(([name, value]) => [name, { type: "text", value }]),
    ),
  } satisfies MiniflareWorkerConfig["env"]);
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
    await initializeRuntime(runtime, token, runId);
    const response = await (
      await runtime.getWorker()
    ).fetch("http://127.0.0.1/schema/prepare", {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      body: JSON.stringify(config),
    });
    if (!response.ok) throw new Error(await response.text());
  } finally {
    await runtime.dispose();
  }
}
