import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { hasScheduledWork, moduleNames, type RuntimeConfig } from "@repo/module-plan";
import { runtimeSecrets } from "@repo/provision/runtime-secrets";
import {
  assembleRuntime,
  deploymentRuntime,
  simulatedWorker,
  initializeRuntime,
} from "@repo/runtime-assembly";
import { loadPreview } from "@repo/site-build";
import { loadSiteConfig, siteVite } from "@repo/site-config";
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

  const prepare = fresh ? assembleRuntime : deploymentRuntime;
  async function options(config: RuntimeConfig): Promise<MiniflareOptions> {
    const contents = await prepare(runtimeSource, config, catalogue);
    const worker = simulatedWorker(contents, config, {
      ...runtimeSecrets(config, storage),
      site: config.data ? "pakshi-site" : undefined,
      siteOrigin,
      token,
      runId,
      staffSecret,
    });
    return {
      host: "127.0.0.1",
      port: 0,
      cf: false,
      resourcePersistencePath: storage,
      enableDevRegistry: true,
      workers: [{ config: worker }],
    };
  }

  const runtime = new Miniflare(await options(current));
  startup.defer(() => runtime.dispose());
  const staff = (await runtime.ready).href;

  await initializeRuntime(runtime, token, runId);

  async function reload() {
    const next = await loadSiteConfig();
    dependencies = next.dependencies;
    const updated = next.runtime;
    try {
      await runtime.setOptions(await options(updated));
      await initializeRuntime(runtime, token, runId);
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
    modules: moduleNames(current),
    close: () => resources.disposeAsync(),
  };
}
