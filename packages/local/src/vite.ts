import { createHash, randomBytes } from "node:crypto";
import { resolve } from "node:path";

import { cloudflare } from "@cloudflare/vite-plugin";
import { workerCompatibility } from "@repo/definition/hosting";
import type { EnvironmentModuleNode, Plugin, PluginOption } from "vite";

import { guardBrowser } from "./browser-guard.ts";
import { runtimeWorker } from "./bundled-runtime.ts";
import { checkPagesWithoutScripts } from "./check-pages.ts";
import { describeBuild } from "./describe.ts";
import { develop } from "./develop.ts";
import { readLook } from "./look.ts";
import { readSecrets } from "./secrets.ts";

const entry = "virtual:pakshi/worker";
const loadedSite = "virtual:pakshi/site";
const lookOfSite = "virtual:pakshi/look";

const loadOnce = `
import { worker } from "${loadedSite}";

const load = () => worker;
`;
/**
 * In development the site loads with the first request: Cloudflare's plugin runs the entry while Vite
 * starts, and a mistake in the site would end Vite there. What came of it stays until the reload,
 * because Vite would run a saved file again by itself, and its handlers would be there twice.
 */
const loadForEachReload = `
const load = async () => {
  // A reload brings another object, so a load that takes longer can't fill that one.
  const current = (globalThis.pakshiSite ??= {});
  current.site ??= await import("${loadedSite}").catch((error) => ({ error }));
  if (current.site.error) throw current.site.error;
  return current.site.worker;
};
import.meta.hot.on("vite:beforeFullReload", () => {
  globalThis.pakshiSite = undefined;
});
`;
/** Vite's server passes no `props` on. */
const localProof = "Pakshi-Local";
const askedLocally = `request.headers.get("${localProof}") === this.env.PAKSHI_LOCAL ? { from: "pakshi" } : {}`;
const entryCode = (isBuild: boolean) => `
import { WorkerEntrypoint, WorkflowEntrypoint } from "cloudflare:workers";
${isBuild ? loadOnce : loadForEachReload}
export default class extends WorkerEntrypoint {
  async fetch(request) {
    return (await load()).fetch(request, this.env, ${isBuild ? "this.ctx.props" : askedLocally});
  }
  // Pakshi Cloud calls it. A Worker in a dispatch namespace can't have a workflow of its own.
  async runWorkflow(event, step) {
    return (await load()).runWorkflow(event, step, this.env);
  }
}
export class Workflows extends WorkflowEntrypoint {
  async run(event, step) {
    return (await load()).runWorkflow(event, step, this.env);
  }
}
`;
const siteCode = `
import { createSiteWorker } from "pakshi/worker";
import handler from "virtual:tanstack-start-server-entry";
import { site } from "/src/site.ts";
import look from "${lookOfSite}";

import.meta.glob("/src/handlers/**/*.{ts,tsx}", { eager: true });
const texts = import.meta.glob("/src/texts/*.json", { eager: true, import: "default" });

export const worker = createSiteWorker({ site, handler, texts, look });
`;

/** Vite leaves a linked package as it is. If it bundled this one, `pakshi` would be there twice. */
const bundledByVite = import.meta.url.includes("/node_modules/") ? ["pakshi/worker"] : [];

const output = ".cloudflare/output/v1";
/**
 * A site in development and its Runtime share it. Vite reads its configuration again while the
 * Runtime goes on, so it has to stay the same.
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
  let siteChanged: ((modules: readonly EnvironmentModuleNode[]) => void) | undefined;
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
    configEnvironment: (name) =>
      name === "ssr"
        ? // Otherwise Vite finds each package while the site loads, and starts that again.
          { optimizeDeps: { entries: ["src/**/*.{ts,tsx}"], include: bundledByVite } }
        : undefined,
    resolveId: (id) =>
      id === entry || id === loadedSite || id === lookOfSite ? `\0${id}` : undefined,
    async load(id) {
      if (id === `\0${entry}`) return entryCode(isBuild);
      if (id === `\0${loadedSite}`) return siteCode;
      if (id !== `\0${lookOfSite}`) return undefined;
      const { look, problems, paths } = await readLook(root);
      for (const problem of problems) this.warn(problem);
      for (const path of paths) this.addWatchFile(path);
      return `export default ${JSON.stringify(look)};`;
    },
    transform: {
      // TanStack Start lists each route's full path here, and Vite names the file after its contents.
      filter: { id: /tanstack-start-manifest:v$/u },
      handler: (code) => ({
        code: code.replaceAll(JSON.stringify(`${root}/`).slice(1, -1), ""),
        map: null,
      }),
    },
    hotUpdate: {
      order: "post",
      /** The site loads again as a whole, and once for all files that are saved together. */
      handler({ modules }) {
        if (this.environment.name !== "ssr" || !modules.length) return;
        siteChanged?.(modules);
        return [];
      },
    },
    async configureServer(server) {
      const development = await develop(server, {
        worker: await runtimeWorker(),
        proof: { [localProof]: secret },
        name: runtimeName,
        secrets: new Set(secrets.keys()),
      });
      siteChanged = development.siteChanged;
      return () => {
        server.middlewares.use((request, response, goOn) => {
          development.waitForSite(request, response).then(() => goOn(), goOn);
        });
      };
    },
    buildApp: {
      order: "post",
      handler: ({ config }) =>
        describeBuild(resolve(root, output), (line) => config.logger.warn(line)),
    },
  };

  return [
    joinSite,
    guardBrowser(),
    checkPagesWithoutScripts(),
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
            PAKSHI: { type: "worker", worker: runtimeName },
            // A deployment has values of its own, and none of these may get into a build.
            ...(!isBuild && {
              ...Object.fromEntries([...secrets].map(([name, value]) => [name, text(value)])),
              PAKSHI_LOCAL: text(secret),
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
