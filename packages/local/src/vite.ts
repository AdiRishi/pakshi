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
import { handlerFiles, handlerFilesGlob } from "./handler-files.ts";
import { readLook } from "./look.ts";
import { pageFunctions } from "./page-functions.ts";
import { readSecrets } from "./secrets.ts";
import { noServerFilesAsText, noServerFilesInWorkers } from "./server-files.ts";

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

import.meta.glob("${handlerFilesGlob}", { eager: true });
const texts = import.meta.glob("/src/texts/*.json", { eager: true, import: "default" });

export const worker = createSiteWorker({ site, handler, texts, look });
`;

/**
 * TanStack finds the site's own `src/router.tsx` and `src/start.ts` under these names, or something
 * empty of its own, and the list of server functions. In a build, Pakshi stands between, and writes a
 * line for what fails there.
 */
const routerEntry = "#tanstack-router-entry";
const between = new Map([
  [
    "#tanstack-start-server-fn-resolver",
    `
import { getServerFnById as find } from "#tanstack-start-server-fn-resolver";
import { findFunction } from "pakshi/worker";

export const getServerFnById = findFunction(find);
`,
  ],
  // Without a file of the site, TanStack keeps other websites from its server functions by itself.
  [
    "#tanstack-start-entry",
    `
import * as own from "#tanstack-start-entry";
import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";
import { watchFunction, watchRequest } from "pakshi/worker";

const watching = createMiddleware({ type: "function" }).server(watchFunction);
const first = createMiddleware().server(watchRequest);
const usual = {
  requestMiddleware: [createCsrfMiddleware({ filter: ({ handlerType }) => handlerType === "serverFn" })],
};
export const startInstance = createStart(async () => {
  const options = own.startInstance ? await own.startInstance.getOptions() : usual;
  return {
    ...options,
    requestMiddleware: [first, ...(options.requestMiddleware ?? [])],
    functionMiddleware: [watching, ...(options.functionMiddleware ?? [])],
  };
});
`,
  ],
]);
/** What a browser asks for ends at a "#", so these names go without it. */
const standIn = "\0virtual:pakshi/between/";
const standInFor = (name: string) => standIn + name.slice(1);

/** The head of a page is filled wherever that is made, also in the browser and in development. */
const routerCode = (isBrowser: boolean, isBuild: boolean) => {
  const [from, make] = isBrowser
    ? ["pakshi/browser", "withHeads(own)"]
    : ["pakshi/worker", isBuild ? "watchRouter(withHeads(own))" : "withHeads(own)"];
  return `
import { getRouter as own } from "${routerEntry}";
import { ${isBuild && !isBrowser ? "watchRouter, " : ""}withHeads } from "${from}";

export const getRouter = ${make};
`;
};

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
  /** What TanStack's names stand for, which Vite puts in their place before it asks anybody. */
  let entries = new Map<string, string>();
  // Two projects that run at the same time must not find each other's Runtime.
  const project = createHash("sha256").update(root).digest("hex").slice(0, 8);
  const runtimeName = `pakshi-runtime-${project}`;
  // A change of the file starts Vite's server again, and that comes here again.
  const secrets = readSecrets(root);
  const siteName = `pakshi-site-${project}`;

  const joinSite: Plugin = {
    name: "pakshi",
    enforce: "pre",
    config({ worker }, { command }) {
      isBuild = command === "build";
      return {
        server: { watch: { ignored: ["**/.pakshi/**"] } },
        // Vite builds the code of a web worker with these plugins alone.
        worker: {
          plugins: () => [
            noServerFilesInWorkers(),
            noServerFilesAsText(),
            guardBrowser(),
            ...(worker?.plugins?.() ?? []),
          ],
        },
      };
    },
    configResolved(config) {
      if (/^\/./u.test(config.base))
        throw new Error(
          `A Pakshi site begins at the root of its address, so its pages can't all be below "${config.base}". Take base out of vite.config.ts.`,
        );
      root = config.root;
      entries = new Map(
        [routerEntry, ...between.keys()].flatMap((name) => [
          [name, name],
          ...config.resolve.alias
            .filter(({ find }) => find === name)
            .map(({ replacement }) => [replacement, name] as const),
        ]),
      );
    },
    configEnvironment: (name) =>
      name === "ssr"
        ? // Otherwise Vite finds each package while the site loads, and starts that again.
          { optimizeDeps: { entries: ["src/**/*.{ts,tsx}"], include: bundledByVite } }
        : undefined,
    resolveId(id, importer) {
      if (id === entry || id === loadedSite || id === lookOfSite) return `\0${id}`;
      const name = entries.get(id);
      if (name === undefined || importer?.startsWith(standIn)) return undefined;
      const isWatched = isBuild && this.environment.name === "ssr";
      return isWatched || name === routerEntry ? standInFor(name) : undefined;
    },
    async load(id) {
      if (id === standInFor(routerEntry))
        return routerCode(this.environment.name === "client", isBuild);
      if (id.startsWith(standIn)) return between.get(`#${id.slice(standIn.length)}`);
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
        root,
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
  };

  /** Cloudflare's plugin writes its description of the Worker in the same moment, so this comes after it. */
  const describeSite: Plugin = {
    name: "pakshi:describe",
    buildApp: {
      order: "post",
      handler: ({ config }) =>
        describeBuild(root, resolve(root, output), (line) => config.logger.warn(line)),
    },
  };

  return [
    joinSite,
    handlerFiles(),
    pageFunctions(),
    noServerFilesAsText(),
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
    describeSite,
  ];
}
