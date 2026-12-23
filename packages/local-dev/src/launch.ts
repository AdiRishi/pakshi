import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { hasFormFiles, hasScheduledWork, type RuntimeConfig } from "@repo/module-plan";
import { runtimeSecrets } from "@repo/provision/runtime-secrets";
import { assembleRuntime } from "@repo/runtime-assembly";
import { loadPreview } from "@repo/site-build";
import { loadSiteConfig, siteVite } from "@repo/site-config";
import * as Schema from "effect/Schema";
import { Miniflare, type MiniflareOptions } from "miniflare";

import { startSession } from "./session.ts";

interface LaunchOptions {
  runtimeSource: string;
  catalogue: string | undefined;
  fresh: boolean;
  built: boolean;
}

export async function launch({ runtimeSource, catalogue, fresh, built }: LaunchOptions) {
  await using startup = new AsyncDisposableStack();
  const { storage, runId, cacheDir, headerFile } = startSession(startup, fresh);
  const vite = await siteVite();
  const siteConfig = built ? await loadPreview() : await loadSiteConfig();
  const buildId = "id" in siteConfig ? siteConfig.id : runId;
  let current = siteConfig.runtime;
  let siteOrigin = "http://localhost";
  let dependencies: string[] = siteConfig.dependencies;
  const token = randomUUID();
  const staffSecret = randomBytes(32).toString("hex");
  const authorization = `Bearer ${token}`;

  async function options(config: RuntimeConfig): Promise<MiniflareOptions> {
    const contents = await assembleRuntime(runtimeSource, config, catalogue);
    const { siteAuthSecret, formReplaySecret } = runtimeSecrets(config, storage);
    return {
      host: "127.0.0.1",
      port: 0,
      cf: false,
      resourcePersistencePath: storage,
      enableDevRegistry: true,
      workers: [
        {
          config: {
            name: "pakshi-runtime",
            compatibilityFlags: ["nodejs_compat"],
            compatibilityDate: "2026-12-01",
            manifest: {
              mainModule: "runtime.mjs",
              modulesRoot: process.cwd(),
              modules: { "runtime.mjs": { type: "esm", contents } },
            },
            env: {
              DB: { type: "d1", id: "site" },
              ...(config.data && { SITE: { type: "worker", worker: "pakshi-site" } }),
              ...(config.media && { MEDIA: { type: "r2", name: "media" } }),
              ...(hasFormFiles(config) && { FORM_FILES: { type: "r2", name: "form-files" } }),
              MODE: { type: "text", value: "simulated" },
              CONFIG: { type: "json", value: Schema.decodeUnknownSync(Schema.MutableJson)(config) },
              SITE_ORIGIN: { type: "text", value: siteOrigin },
              ...(siteAuthSecret && { SITE_AUTH_SECRET: { type: "text", value: siteAuthSecret } }),
              ...(formReplaySecret && {
                FORM_REPLAY_SECRET: { type: "text", value: formReplaySecret },
              }),
              RUN_ID: { type: "text", value: runId },
              STAFF_PROJECT: { type: "text", value: "local" },
              STAFF_SECRET: { type: "text", value: staffSecret },
              STAFF_TOKEN: { type: "text", value: token },
            },
          },
        },
      ],
    };
  }

  const runtime = new Miniflare(await options(current));
  startup.defer(() => runtime.dispose());
  const staff = (await runtime.ready).href;

  async function initialize() {
    const response = await fetch(new URL("/initialize", staff), {
      method: "POST",
      headers: { authorization },
    });
    const result = await response.text();
    if (response.status === 400) throw new Error(result);
    if (!response.ok || result !== runId)
      throw new Error("Failed to initialize the local Runtime.");
  }
  await initialize();

  async function reload() {
    const next = await loadSiteConfig();
    dependencies = next.dependencies;
    const updated = next.runtime;
    try {
      await runtime.setOptions(await options(updated));
      await initialize();
      current = updated;
    } catch (error) {
      await runtime.setOptions(await options(current));
      throw error;
    }
  }

  let pending = Promise.resolve();
  let loadFailed = false;
  function configChanged(event: string, file: string) {
    pending = pending.then(async () => {
      // Failed imports are absent from Vite's last successful dependency list.
      const possibleFix = loadFailed && (event === "add" || event === "change");
      if (!possibleFix && !dependencies.includes(resolve(file))) return;
      try {
        await reload();
        loadFailed = false;
      } catch (error) {
        loadFailed = true;
        console.error("Cannot reload pakshi.config.ts", error);
      }
    });
  }

  const listen = { host: "localhost", port: 0 };
  const server = built
    ? await vite.preview({ preview: listen })
    : await vite.createServer({
        cacheDir,
        plugins: [
          {
            name: "pakshi:site-config",
            configureServer(server) {
              server.watcher.on("all", configChanged);
            },
          },
        ],
        server: {
          ...listen,
          watch: {
            // Chokidar otherwise drops changes within 50 ms of the first save.
            awaitWriteFinish: { stabilityThreshold: 75, pollInterval: 15 },
            ignored: ["**/.pakshi/**"],
          },
          fs: {
            // Configuring deny replaces Vite's defaults.
            deny: [
              ".env",
              ".env.*",
              "*.{crt,pem,key,p12,pfx,cer,der}",
              ".npmrc",
              ".yarnrc.yml",
              "**/.git/**",
              "**/.pakshi/!(vite/**)",
            ],
          },
        },
      });
  startup.defer(() => server.close());
  if ("listen" in server) await server.listen();

  const site = server.resolvedUrls?.local[0];
  if (!site) throw new Error("Vite did not start a local server.");
  // Vite picks its port after connecting to the Runtime through the dev registry.
  siteOrigin = new URL(site).origin;
  await runtime.setOptions(await options(current));
  const response = await fetch(new URL("/api/ready", site));
  if (!response.ok || (await response.text()) !== runId) {
    throw new Error("The site failed to read from this run's Runtime.");
  }

  async function deliver() {
    if (!hasScheduledWork(current)) return;
    const worker = await runtime.getWorker();
    await worker.scheduled();
  }
  const timer = setInterval(() => {
    pending = pending
      .then(deliver)
      .catch((error) => console.error("Failed to run scheduled work", error));
  }, 1000);
  startup.defer(() => {
    clearInterval(timer);
    return pending;
  });

  writeFileSync(headerFile, `Authorization: ${authorization}`, { mode: 0o600 });
  const resources = startup.move();
  return {
    site,
    staff,
    headerFile,
    runId,
    buildId,
    modules: Object.keys(current),
    close: () => resources.disposeAsync(),
  };
}
