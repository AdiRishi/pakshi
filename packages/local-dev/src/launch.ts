import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

import type { FormsConfig, SiteConfig } from "@repo/forms-contract";
import * as Schema from "effect/Schema";
import { Miniflare, type MiniflareOptions } from "miniflare";

import { loadSiteConfig, siteVite } from "./config.ts";
import { identifyBuild, startSession } from "./session.ts";

interface LaunchOptions {
  runtimeSource: string;
  fresh: boolean;
  built: boolean;
}

function forms(config: SiteConfig) {
  const [module] = Object.values(config.modules);
  if (!module) throw new Error("Enable Forms in pakshi.config.ts.");
  return module;
}

export async function launch({ runtimeSource, fresh, built }: LaunchOptions) {
  await using startup = new AsyncDisposableStack();
  const { storage, runId, cacheDir, headerFile } = startSession(startup, fresh);
  const vite = await siteVite();
  let { config, dependencies } = await loadSiteConfig();
  let current = forms(config);
  const buildId = built ? identifyBuild(runtimeSource, JSON.stringify(config)) : runId;
  const token = randomUUID();
  const authorization = `Bearer ${token}`;

  function options(module: FormsConfig): MiniflareOptions {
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
            compatibilityDate: "2026-12-01",
            manifest: {
              mainModule: "runtime.mjs",
              modulesRoot: process.cwd(),
              modules: { "runtime.mjs": { type: "esm", contents: runtimeSource } },
            },
            env: {
              DB: { type: "d1", id: "site" },
              CONFIG: { type: "json", value: Schema.decodeUnknownSync(Schema.MutableJson)(module) },
              RUN_ID: { type: "text", value: runId },
              STAFF_TOKEN: { type: "text", value: token },
            },
          },
        },
      ],
    };
  }

  const runtime = new Miniflare(options(current));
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
    const updated = forms(next.config);
    try {
      await runtime.setOptions(options(updated));
      await initialize();
      current = updated;
    } catch (error) {
      await runtime.setOptions(options(current));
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
              "**/.pakshi/data/**",
            ],
          },
        },
      });
  startup.defer(() => server.close());
  if ("listen" in server) await server.listen();

  const site = server.resolvedUrls?.local[0];
  if (!site) throw new Error("Vite did not start a local server.");
  const response = await fetch(new URL("/api/ready", site));
  if (!response.ok || (await response.text()) !== runId) {
    throw new Error("The site failed to read from this run's Runtime.");
  }

  async function deliver() {
    if (!current.notify) return;
    const worker = await runtime.getWorker();
    await worker.scheduled();
  }
  const timer = setInterval(() => {
    pending = pending
      .then(deliver)
      .catch((error) => console.error("Failed to process notifications", error));
  }, 1000);
  startup.defer(() => {
    clearInterval(timer);
    return pending;
  });

  writeFileSync(headerFile, `Authorization: ${authorization}`, { mode: 0o600 });
  const resources = startup.move();
  return { site, staff, headerFile, runId, buildId, close: () => resources.disposeAsync() };
}
