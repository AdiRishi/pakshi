import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { moduleNames, type RuntimeConfig } from "@repo/module-plan";
import type { SiteSettings } from "@repo/protocol";
import { runtimeSecrets } from "@repo/provision/runtime-secrets";
import type { WorkflowBundle } from "@repo/release-format";
import {
  bundleModules,
  initializeRuntime,
  linkRuntime,
  simulatedWorker,
} from "@repo/runtime-assembly";
import {
  buildWorkflows,
  isWorkflowEntry,
  loadPreview,
  localSettings,
  localSettingsFile,
} from "@repo/site-build";
import type { SiteWorker } from "@repo/site-callbacks/dispatch";
import { loadSiteConfig, siteVite } from "@repo/site-config";
import { workflowRevisions } from "@repo/workflow-protocol";
import {
  getDefaultDevRegistryPath,
  getWorkerRegistry,
  Miniflare,
  type MiniflareOptions,
} from "miniflare";

import { startSession } from "./session.ts";
import { seedStore } from "./store.ts";
import { isWorkflowWorker, localWorkflows } from "./workflows.ts";

interface LaunchOptions {
  runtimeSource: string;
  catalogue: string | undefined;
  fresh: boolean;
  storeFile?: string | undefined;
  built: boolean;
  /** A check that only starts the site can run without the values for its settings. */
  needsSettings: boolean;
}

const runtimeName = "pakshi-runtime";
const candidate = "pakshi-candidate";

/** The Runtime runs jobs, hooks and staff actions in the Site Worker. */
function needsSite(config: RuntimeConfig) {
  return config.site !== undefined;
}

function siteWorkerName() {
  const registry = getWorkerRegistry(getDefaultDevRegistryPath());
  const names = Object.keys(registry).filter(
    (name) => name !== runtimeName && name !== candidate && !isWorkflowWorker(name),
  );
  const [site] = names;
  if (!site || names.length !== 1) {
    throw new Error(
      `Expected one Site Worker in this run's Cloudflare registry. Give it a name other than ${runtimeName} or ${candidate}.`,
    );
  }
  return site;
}

export async function launch({
  runtimeSource,
  catalogue,
  fresh,
  built,
  storeFile,
  needsSettings,
}: LaunchOptions) {
  if (storeFile && !fresh) throw new Error("Use --seed-store only with --fresh.");
  await using startup = new AsyncDisposableStack();
  const { storage, runId, cacheDir, headerFile } = startSession(startup, fresh);
  const vite = await siteVite();
  const siteConfig = built ? await loadPreview() : await loadSiteConfig();
  const buildId = "id" in siteConfig ? siteConfig.id : runId;
  async function prepare(
    config: RuntimeConfig,
    declared: readonly string[],
    settings: SiteSettings,
    saved?: readonly WorkflowBundle[],
  ) {
    const values = needsSettings ? localSettings(settings) : {};
    const { workflows, dependencies } = saved
      ? { workflows: saved, dependencies: [] }
      : await buildWorkflows(declared);
    const code = await bundleModules(config.modules ?? [], { catalogue });
    return {
      config,
      contents: await linkRuntime(runtimeSource, code),
      workflows: localWorkflows(storage, workflows, values),
      /** Everything that can change in the Runtime. esbuild links the same code in different ways. */
      identity: JSON.stringify([config, [...code], workflowRevisions(workflows), values]),
      dependencies: [
        ...dependencies,
        ...(Object.keys(settings).length ? [resolve(localSettingsFile)] : []),
        // The site's own modules, which pakshi.config.ts names without importing them.
        ...(config.modules ?? []).flatMap(({ runtime }) =>
          runtime.startsWith(".") ? [resolve(runtime)] : [],
        ),
      ],
    };
  }
  let current = await prepare(
    siteConfig.runtime,
    "id" in siteConfig ? [] : siteConfig.workflows,
    siteConfig.settings,
    "id" in siteConfig ? siteConfig.workflows : undefined,
  );
  let siteOrigin: string | undefined;
  let publicUrl: string | undefined;
  let dependencies = [...siteConfig.dependencies, ...current.dependencies];
  const token = randomUUID();
  const staffSecret = randomBytes(32).toString("hex");
  const authorization = `Bearer ${token}`;

  function worker({ config, contents }: typeof current) {
    return simulatedWorker(contents, config, {
      ...runtimeSecrets(storage),
      site: needsSite(config) && siteOrigin ? siteWorkerName() : undefined,
      siteOrigin: siteOrigin ?? "http://localhost",
      publicUrl,
      token,
      runId,
      staffSecret,
    });
  }

  function options(config: typeof current, next?: typeof current): MiniflareOptions {
    const main = worker(config);
    const workers = [{ config: main }, ...config.workflows.configure(main)];
    // The candidate only checks the database, so it must not take jobs from the live one.
    if (next) {
      const checked = worker(next);
      const env = { ...checked.env, CANDIDATE: { type: "text" as const, value: "true" } };
      workers.push({ config: { ...checked, name: candidate, triggers: [], env } });
    }
    return {
      host: "127.0.0.1",
      port: 0,
      cf: false,
      resourcePersistencePath: storage,
      enableDevRegistry: true,
      workers,
    };
  }

  const runtime = new Miniflare(options(current));
  startup.defer(() => runtime.dispose());
  const staff = (await runtime.ready).href;
  publicUrl = staff;

  /** Restarts the Runtime. Its queue starts empty, so the Runtime then gives up on the lost jobs. */
  async function restart(config: typeof current) {
    await runtime.setOptions(options(config));
    await initializeRuntime(runtime, token, runId);
  }

  async function activate(config: typeof current) {
    if (config.workflows.enabled)
      await config.workflows.select(runtime, authorization, () => restart(config));
  }

  await initializeRuntime(runtime, token, runId);
  if (storeFile) {
    if (!current.config.modules?.some(({ id }) => id === "commerce"))
      throw new Error("Enable Commerce before seeding a store.");
    await seedStore(runtime, authorization, storeFile);
  }
  await activate(current);

  async function replace(updated: typeof current) {
    try {
      // The site and Studio keep the working configuration until the database is ready.
      await runtime.setOptions(options(current, updated));
      await initializeRuntime(runtime, token, runId, candidate);
      await restart(updated);
      await activate(updated);
      current = updated;
    } catch (error) {
      await restart(current);
      throw error;
    }
  }

  let pending = Promise.resolve();
  /** Runs work on the Runtime one after the other, so an older restart cannot undo a newer one. */
  function enqueue(work: () => Promise<void>) {
    const done = pending.then(work);
    pending = done.catch(() => {});
    return done;
  }

  let loadFailed = false;
  function configChanged(event: string, file: string) {
    enqueue(async () => {
      // Failed imports are absent from Vite's last successful dependency list.
      const possibleFix = loadFailed && (event === "add" || event === "change");
      if (!possibleFix && !isWorkflowEntry(resolve(file)) && !dependencies.includes(resolve(file)))
        return;
      loadFailed = true;
      const next = await loadSiteConfig();
      const updated = await prepare(next.runtime, next.workflows, next.settings);
      dependencies = [...next.dependencies, ...updated.dependencies];
      loadFailed = false;
      // A restart cuts off every request that is calling the Runtime.
      if (updated.identity !== current.identity) await replace(updated);
    }).catch((error) => console.error("Cannot reload pakshi.config.ts", error));
  }

  const readWorkerFiles = () =>
    [localSettingsFile, "cloudflare.config.ts"]
      .map((file) => (existsSync(file) ? readFileSync(file, "utf8") : ""))
      .join("\0");
  let workerFiles = "";

  const listen = { host: "localhost", port: 0 };
  const server = built
    ? await vite.preview({ preview: listen })
    : await vite.createServer({
        cacheDir,
        plugins: [
          {
            name: "pakshi:site-config",
            config: {
              order: "pre",
              handler() {
                workerFiles = readWorkerFiles();
              },
            },
            configureServer: {
              order: "post",
              async handler(server) {
                server.watcher.on("all", configChanged);
                // While Vite replaces its server, Cloudflare's plugin misses a change to these files.
                server.httpServer?.once("listening", () => {
                  if (readWorkerFiles() === workerFiles) return;
                  server
                    .restart()
                    .catch((error) => console.error("Cannot restart the site", error));
                });
                // Cloudflare restarts Vite when the Worker configuration changes.
                await enqueue(async () => {
                  if (siteOrigin && needsSite(current.config)) await restart(current);
                });
              },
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
  // The preview server can listen before Cloudflare registers its Worker.
  const response = await fetch(new URL("/api/ready", site));
  if (!response.ok || (await response.text()) !== runId) {
    throw new Error("The site failed to read from this run's Runtime.");
  }
  await enqueue(() => {
    siteOrigin = new URL(site).origin;
    return restart(current);
  });

  /** Checks that the Runtime can run the site's own handlers. */
  async function checkSiteCalls() {
    if (!needsSite(current.config)) return;
    const { SITE } = await runtime.getBindings<{ SITE?: SiteWorker }>();
    let answer = "";
    try {
      await SITE?.pakshi({ handler: "check", input: null });
    } catch (error) {
      answer = String(error);
    }
    if (!answer.includes("This release has no check handler"))
      throw new Error(
        "The Runtime cannot run this site's jobs or staff actions. Add the pakshi method to the default WorkerEntrypoint in src/worker.ts. See pnpm exec pakshi docs jobs.",
      );
  }

  async function deliver() {
    const worker = await runtime.getWorker();
    await worker.scheduled();
  }
  const timer = setInterval(() => {
    enqueue(deliver).catch((error) => console.error("Failed to run scheduled work", error));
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
    modules: moduleNames(current.config),
    checkSiteCalls,
    close: () => resources.disposeAsync(),
  };
}
