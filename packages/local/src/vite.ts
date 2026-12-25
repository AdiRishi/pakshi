import { createHash, randomBytes } from "node:crypto";
import { join, resolve } from "node:path";

import { cloudflare } from "@cloudflare/vite-plugin";
import { workerCompatibility } from "@repo/definition";
import type { EnvironmentModuleNode, Plugin, PluginOption } from "vite";

import { runtimeWorker } from "./bundled-runtime.ts";
import { describeBuild } from "./describe.ts";
import { develop } from "./develop.ts";
import { readSecrets } from "./secrets.ts";

const entry = "virtual:pakshi/worker";
const entryCode = `
import { WorkerEntrypoint, WorkflowEntrypoint } from "cloudflare:workers";
import { createSiteWorker } from "pakshi/worker";
import handler from "@tanstack/react-start/server-entry";
import { site } from "/src/site.ts";

import.meta.glob("/src/handlers/**/*.{ts,tsx}", { eager: true });

const worker = createSiteWorker({ site, handler });

export default class extends WorkerEntrypoint {
  fetch(request) {
    return worker.fetch(request, this.env);
  }
  // Pakshi Cloud calls it. A Worker in a dispatch namespace can't have a workflow of its own.
  runWorkflow(event, step) {
    return worker.runWorkflow(event, step, this.env);
  }
}
export class Workflows extends WorkflowEntrypoint {
  run(event, step) {
    return worker.runWorkflow(event, step, this.env);
  }
}
`;

const output = ".cloudflare/output/v1";
/**
 * A site in development and its Runtime share it, and a deployment gives both another one. Vite reads
 * its configuration again while the Runtime goes on, so it has to stay the same.
 */
const secret = randomBytes(32).toString("hex");
const text = (value: string) => ({ type: "text" as const, value });

/**
 * Connects `src/site.ts` and `src/handlers` to TanStack Start, and builds the site's Worker. Put it
 * first in `plugins`. `vite dev` also runs Pakshi, with its data in `.pakshi` and Studio.
 *
 * ```ts
 * export default defineConfig({ plugins: [pakshi(), tanstackStart(), react()] });
 * ```
 */
export function pakshi(): PluginOption {
  if (process.env.VITEST) return import("./vite-test.ts").then(({ testPlugins }) => testPlugins());

  let isBuild = false;
  let root = process.cwd();
  // Two projects that run at the same time must not find each other's Runtime.
  const project = createHash("sha256").update(root).digest("hex").slice(0, 8);
  const runtimeName = `pakshi-runtime-${project}`;
  // A change of the file starts Vite's server again, and that comes here again.
  const secrets = readSecrets(root);
  const siteName = `pakshi-site-${project}`;

  const joinSite: Plugin = {
    name: "pakshi",
    enforce: "pre",
    config(_, { command }) {
      isBuild = command === "build";
      return { server: { watch: { ignored: ["**/.pakshi/**"] } } };
    },
    configResolved(config) {
      root = config.root;
    },
    resolveId: (id) => (id === entry ? `\0${entry}` : undefined),
    load: (id) => (id === `\0${entry}` ? entryCode : undefined),
    transform: {
      // TanStack Start lists each route's full path here, and Vite names the file after its contents.
      filter: { id: /tanstack-start-manifest:v$/u },
      handler: (code) => ({
        code: code.replaceAll(JSON.stringify(`${root}/`).slice(1, -1), ""),
        map: null,
      }),
    },
    /** A handler registers with the site once, so the site has to start again with it. */
    hotUpdate({ file, modules }) {
      if (!file.startsWith(join(root, "src/handlers"))) return;
      const site = this.environment.moduleGraph.getModulesByFile(join(root, "src/site.ts"));
      return [...modules, ...(site ?? new Set<EnvironmentModuleNode>())];
    },
    async configureServer(server) {
      await develop(server, {
        worker: await runtimeWorker(),
        secret,
        name: runtimeName,
        secrets: new Set(secrets.keys()),
      });
    },
    buildApp: {
      order: "post",
      handler: () => describeBuild(resolve(root, output)),
    },
  };

  return [
    joinSite,
    cloudflare({
      inspectorPort: false,
      persistState: { path: ".pakshi/site" },
      remoteBindings: false,
      config: ({ worker, ...rest }) => ({
        ...rest,
        worker: {
          ...worker,
          name: siteName,
          entrypoint: entry,
          ...workerCompatibility,
          env: {
            ASSETS: { type: "assets" },
            PAKSHI: { type: "worker", worker: runtimeName, props: { door: "site" } },
            // A deployment has values of its own, and none of these may get into a build.
            ...(!isBuild && {
              ...Object.fromEntries([...secrets].map(([name, value]) => [name, text(value)])),
              PAKSHI_SECRET: text(secret),
              WORKFLOWS: {
                type: "workflow" as const,
                name: "workflows",
                worker: siteName,
                exportName: "Workflows",
              },
            }),
          },
        },
      }),
    }),
  ];
}
