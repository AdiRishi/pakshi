import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { hasScheduledWork, moduleNames, type RuntimeConfig } from "@repo/module-plan";
import { runtimeSecrets } from "@repo/provision/runtime-secrets";
import type { WorkflowBundle } from "@repo/release-format";
import { assembleRuntime, simulatedWorker, initializeRuntime } from "@repo/runtime-assembly";
import { buildWorkflows, isWorkflowEntry, loadPreview } from "@repo/site-build";
import { loadSiteConfig, siteVite } from "@repo/site-config";
import type { StaffBindings } from "@repo/staff-api";
import { StaffListDecision } from "@repo/staff-api/records";
import * as Schema from "effect/Schema";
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
}

const runtimeName = "pakshi-runtime";
const candidate = "pakshi-candidate";
const isListDecision = Schema.is(StaffListDecision);

function needsSite(config: RuntimeConfig) {
  return Boolean(config.data || config.callbacks?.length);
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

export async function launch({ runtimeSource, catalogue, fresh, built, storeFile }: LaunchOptions) {
  if (storeFile && !fresh) throw new Error("Use --seed-store only with --fresh.");
  await using startup = new AsyncDisposableStack();
  const { storage, runId, cacheDir, headerFile } = startSession(startup, fresh);
  const vite = await siteVite();
  const siteConfig = built ? await loadPreview() : await loadSiteConfig();
  const buildId = "id" in siteConfig ? siteConfig.id : runId;
  async function prepare(config: RuntimeConfig, saved?: readonly WorkflowBundle[]) {
    const { workflows, dependencies } = saved
      ? { workflows: saved, dependencies: [] }
      : await buildWorkflows();
    return {
      config,
      contents: await assembleRuntime(runtimeSource, config, catalogue),
      workflows: localWorkflows(storage, workflows),
      dependencies,
    };
  }
  let current = await prepare(
    siteConfig.runtime,
    "workflows" in siteConfig ? siteConfig.workflows : undefined,
  );
  let siteOrigin: string | undefined;
  let paymentUrl: string | undefined;
  let dependencies = [...siteConfig.dependencies, ...current.dependencies];
  const token = randomUUID();
  const staffSecret = randomBytes(32).toString("hex");
  const authorization = `Bearer ${token}`;

  function worker({ config, contents }: typeof current) {
    return simulatedWorker(contents, config, {
      ...runtimeSecrets(config, storage),
      site: needsSite(config) && siteOrigin ? siteWorkerName() : undefined,
      siteOrigin: siteOrigin ?? "http://localhost",
      paymentUrl,
      token,
      runId,
      staffSecret,
    });
  }

  function options(config: typeof current, next?: typeof current): MiniflareOptions {
    const main = worker(config);
    const workers = [{ config: main }, ...config.workflows.configure(main)];
    if (next) workers.push({ config: { ...worker(next), name: candidate } });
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
  paymentUrl = staff;

  async function activate(config: typeof current) {
    if (config.workflows.enabled)
      await config.workflows.select(runtime, authorization, () =>
        runtime.setOptions(options(config)),
      );
  }

  await initializeRuntime(runtime, token, runId);
  if (storeFile) {
    if (!current.config.commerce) throw new Error("Enable Commerce before seeding a store.");
    const { DB } = await runtime.getBindings<StaffBindings>();
    await seedStore(DB, storeFile);
  }
  await activate(current);

  async function reload() {
    const next = await loadSiteConfig();
    const updated = await prepare(next.runtime);
    dependencies = [...next.dependencies, ...updated.dependencies];
    try {
      // The site and Studio keep the working configuration until the database is ready.
      await runtime.setOptions(options(current, updated));
      await initializeRuntime(runtime, token, runId, candidate);
      await runtime.setOptions(options(updated));
      if (updated.workflows.enabled && !current.workflows.enabled)
        await initializeRuntime(runtime, token, runId);
      await activate(updated);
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
      if (!possibleFix && !isWorkflowEntry(resolve(file)) && !dependencies.includes(resolve(file)))
        return;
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
            configureServer: {
              order: "post",
              async handler(server) {
                server.watcher.on("all", configChanged);
                // Cloudflare restarts Vite when the Worker configuration changes.
                if (siteOrigin && needsSite(current.config))
                  await runtime.setOptions(options(current));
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
  siteOrigin = new URL(site).origin;
  await runtime.setOptions(options(current));

  async function checkStaffActions() {
    if (!current.config.data) return;
    const { SITE } = await runtime.getBindings<StaffBindings>();
    if (!SITE) throw new Error("The local Runtime needs a SITE binding for staffAction.");
    const actor = { id: randomUUID(), owner: true };
    for (const collection of Object.keys(current.config.data.collections)) {
      let decision: unknown;
      try {
        decision = await SITE.staffAction({
          operation: "list",
          actor,
          collection,
          records: [],
          locale: "en",
        });
      } catch (cause) {
        throw new Error(
          `Could not call staffAction for "${collection}". Check the list handler on the default WorkerEntrypoint in src/worker.ts. Run pnpm exec pakshi docs for an example.`,
          { cause },
        );
      }
      if (
        !isListDecision(decision) ||
        (decision.status === "allowed" && decision.cards.length > 0)
      ) {
        throw new Error(
          `staffAction returned an invalid decision for the empty "${collection}" list.`,
        );
      }
    }
  }

  async function deliver() {
    if (!hasScheduledWork(current.config) && !current.workflows.enabled) return;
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
    modules: moduleNames(current.config),
    checkStaffActions,
    close: () => resources.disposeAsync(),
  };
}
