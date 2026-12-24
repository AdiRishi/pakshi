import { randomBytes, randomUUID } from "node:crypto";

import { deadLetterQueue } from "@repo/jobs";
import { hasFormFiles, type RuntimeConfig } from "@repo/module-plan";
import * as Schema from "effect/Schema";
import { Miniflare, type MiniflareWorkerConfig } from "miniflare";

const jobQueue = "pakshi-jobs";

interface Settings {
  token: string;
  runId: string;
  siteOrigin: string;
  paymentUrl?: string | undefined;
  site?: string | undefined;
  siteAuthSecret?: string;
  formReplaySecret?: string;
  staffSecret?: string;
}

export function simulatedWorker(
  contents: string,
  config: RuntimeConfig,
  settings: Settings,
): MiniflareWorkerConfig {
  const { token, runId, siteOrigin, site, staffSecret, siteAuthSecret, formReplaySecret } =
    settings;
  return {
    name: "pakshi-runtime",
    triggers: [
      {
        type: "queue",
        name: jobQueue,
        maxBatchTimeout: 0,
        maxRetries: 3,
        retryDelay: 1,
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
      ...(config.content && { BACKFILL_LOADER: { type: "worker-loader" } }),
      ...(site && { SITE: { type: "worker", worker: site } }),
      ...(config.media && { MEDIA: { type: "r2", name: "media" } }),
      ...(hasFormFiles(config) && { FORM_FILES: { type: "r2", name: "form-files" } }),
      ...(config.payments && {
        PAYMENT_URL: { type: "text", value: settings.paymentUrl ?? "http://127.0.0.1/" },
      }),
      MODE: { type: "text", value: "simulated" },
      CONFIG: { type: "json", value: Schema.decodeUnknownSync(Schema.MutableJson)(config) },
      SITE_ORIGIN: { type: "text", value: siteOrigin },
      ...(siteAuthSecret && { SITE_AUTH_SECRET: { type: "text", value: siteAuthSecret } }),
      ...(formReplaySecret && {
        FORM_REPLAY_SECRET: { type: "text", value: formReplaySecret },
      }),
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

export async function checkRuntime(contents: string, config: RuntimeConfig) {
  const token = randomUUID();
  const runId = randomUUID();
  const worker = simulatedWorker(contents, config, {
    token,
    runId,
    siteOrigin: "https://site.invalid",
    siteAuthSecret: randomBytes(32).toString("hex"),
    formReplaySecret: randomBytes(32).toString("hex"),
  });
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
  } finally {
    await runtime.dispose();
  }
}
