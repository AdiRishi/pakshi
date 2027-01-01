import { createHash } from "node:crypto";
import { join, resolve } from "node:path";

import { cloudflare } from "@cloudflare/vite-plugin";
import { hashedAssets, namesBeside, workerCompatibility } from "@repo/definition/hosting";
import {
  type EnvironmentModuleNode,
  normalizePath,
  type Plugin,
  type PluginOption,
  type UserConfig,
  type ViteDevServer,
} from "vite";

import { guardBrowser } from "./browser-guard.ts";
import { checkPagesWithoutScripts } from "./check-pages.ts";
import { checkApp, describeBuild } from "./describe.ts";
import { develop } from "./develop.ts";
import { handlersOfApp, sayLeftOut } from "./existing-app/find-files.ts";
import { handlerFiles } from "./handler-files.ts";
import { hasOwnCloudflare, hasTanStack, pluginsIn } from "./installed-plugins.ts";
import { readLook } from "./look.ts";
import { readOwnSite } from "./own-site.ts";
import { pageFunctions } from "./page-functions.ts";
import { generatedFile, registerApp, registerSite } from "./register.ts";
import { readSecrets } from "./secrets.ts";
import { noServerFilesAsText, noServerFilesInWorkers } from "./server-files.ts";
import { siteFile, siteImports } from "./site-files.ts";
import { studioMenu } from "./studio-menu.ts";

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
const entryCode = (isBuild: boolean) => `
import { WorkerEntrypoint, WorkflowEntrypoint } from "cloudflare:workers";
${isBuild ? loadOnce : loadForEachReload}
export default class extends WorkerEntrypoint {
  async fetch(request) {
    return (await load()).fetch(request, this.env, this.ctx.props);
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
const siteCode = (actions: ReadonlySet<string>) => `
import { createSiteWorker } from "pakshi/worker";
import handler from "virtual:tanstack-start-server-entry";
import { site } from "/${siteFile}";
import look from "${lookOfSite}";
${siteImports}

const serverFunctions = process.env.TSS_SERVER_FN_BASE;
export const worker = createSiteWorker({ site, handler, studio, texts, look, serverFunctions, turnstileActions: ${JSON.stringify([...actions].sort())} });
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

interface Project {
  readonly isBuild: boolean;
  /** The app was there before Pakshi, and brings Cloudflare's plugin and a Worker of its own. */
  readonly isApp: boolean;
}

/** What Pakshi adds to the router is the same in development, and the browser has its own half. */
const routerCode = (isBrowser: boolean, { isBuild, isApp }: Project) => {
  const server = isBuild && !isBrowser;
  const watches = server && !isApp;
  const prepare = isApp && !isBrowser ? "prepareRouterOfApp" : "prepareRouter";
  const prepared = `${prepare}(own${server ? ", waitUntil" : ""})`;
  return `
${server ? 'import { waitUntil } from "cloudflare:workers";' : ""}
import { getRouter as own } from "${routerEntry}";
import { ${prepare}${watches ? ", watchRouter" : ""} } from "pakshi/${isBrowser ? "browser" : "worker"}";

export const getRouter = ${watches ? `watchRouter(${prepared})` : prepared};
`;
};

/** Vite leaves a linked package as it is. If it bundled this one, `pakshi` would be there twice. */
const isInstalled = import.meta.url.includes("/node_modules/");
const bundledByVite = isInstalled ? ["pakshi/worker"] : [];
const bundledInApp = isInstalled ? [...bundledByVite, "pakshi/app"] : [];

const output = ".cloudflare/output/v1";
const text = (value: string) => ({ type: "text" as const, value });

type RecordSource = (output: string, inputs: ReadonlySet<string>) => Promise<void>;

export function sitePlugins(
  capture: (root: string, project: string) => Promise<RecordSource>,
): PluginOption {
  if (process.env.VITEST) return import("./vite-test.ts").then(({ testPlugins }) => testPlugins());

  let record: RecordSource | undefined;
  const inputs = new Set<string>();
  const protectedActions = new Set<string>();
  let isBuild = false;
  let isApp = false;
  let bundleBrowser = false;
  let development: Awaited<ReturnType<typeof develop>> | undefined;
  let root: string;
  let hasServerFunctions = false;
  const writeOfApp = async () => {
    await registerApp(root, { look: (await readLook(root)).look, hasServerFunctions });
  };
  /** What TanStack's names stand for, which Vite puts in their place before it asks anybody. */
  let entries = new Map<string, string>();
  let runtimeName: string;
  let siteName: string;
  let secrets: ReadonlyMap<string, string>;

  const joinSite: Plugin = {
    name: "pakshi",
    enforce: "pre",
    config({ worker, plugins, root: folder = "." }, { command }) {
      // Two projects in the same process must not find each other's Runtime.
      root = resolve(folder);
      const project = createHash("sha256").update(root).digest("hex").slice(0, 8);
      runtimeName = `pakshi-runtime-${project}`;
      siteName = `pakshi-site-${project}`;
      secrets = readSecrets(root);
      isBuild = command === "build";
      isApp = hasOwnCloudflare(plugins, ours);
      bundleBrowser = isInstalled && !isBuild && hasTanStack({ plugins: pluginsIn(plugins) });
      return {
        ...(!isApp && { build: { assetsDir: hashedAssets } }),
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
    async configResolved(config) {
      if (/^\/./u.test(config.base))
        throw new Error(
          isApp
            ? `This app has all of its pages below "${config.base}", and Pakshi doesn't work in such an app yet.`
            : `A Pakshi site begins at the root of its address, so its pages can't all be below "${config.base}". Take base out of vite.config.ts.`,
        );
      root = config.root;
      hasServerFunctions = hasTanStack(config);
      if (isApp) await writeOfApp();
      else await registerSite(root);
      if (isBuild && !isApp) {
        const { cloud } = await readOwnSite(root);
        if (cloud) {
          record = await capture(root, cloud);
          for (const file of config.configFileDependencies) inputs.add(file);
        }
      }
      entries = new Map(
        [routerEntry, ...between.keys()].flatMap((name) => [
          [name, name],
          ...config.resolve.alias
            .filter(({ find }) => find === name)
            .map(({ replacement }) => [replacement, name] as const),
        ]),
      );
    },
    // Otherwise Vite finds each package while the site loads, and starts that again. For a moment, there
    // would be two of `pakshi`.
    configEnvironment(name, { optimizeDeps }) {
      if (name === "client") {
        // The router and page functions import this after Vite has scanned the site's files.
        if (!bundleBrowser || optimizeDeps?.noDiscovery) return;
        if (optimizeDeps?.exclude?.some((id) => id === "pakshi" || id === "pakshi/browser")) return;
        return { optimizeDeps: { include: ["pakshi/browser"] } };
      }
      if (!isApp)
        return name === "ssr"
          ? { optimizeDeps: { entries: ["src/**/*.{ts,tsx}"], include: bundledByVite } }
          : undefined;
      // Only Cloudflare's plugin lets Vite bundle the packages of a Worker.
      return optimizeDeps?.noDiscovery === false
        ? { optimizeDeps: { include: bundledInApp } }
        : undefined;
    },
    resolveId(id, importer) {
      if (id === entry || id === loadedSite || id === lookOfSite) return `\0${id}`;
      const name = entries.get(id);
      if (name === undefined || importer?.startsWith(standIn)) return undefined;
      const isWatched = isBuild && !isApp && this.environment.name === "ssr";
      return isWatched || name === routerEntry ? standInFor(name) : undefined;
    },
    async load(id) {
      if (id === standInFor(routerEntry))
        return routerCode(this.environment.name === "client", { isBuild, isApp });
      if (id.startsWith(standIn)) return between.get(`#${id.slice(standIn.length)}`);
      if (id === `\0${entry}`) return entryCode(isBuild);
      if (id === `\0${loadedSite}`) return siteCode(protectedActions);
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
        if (this.environment.name === "client" || !modules.length) return;
        // What the site doesn't use changes as the app is used to.
        if (isApp && !isPartOf(join(root, generatedFile), modules)) return;
        development?.siteChanged(modules);
        return [];
      },
    },
    closeServer({ reason }) {
      if (reason === "close") return development?.stop();
    },
    async configureServer(server) {
      const start = async () => {
        development = await develop(server, {
          root,
          name: isApp ? await runtimeOfApp(root) : runtimeName,
          // An app can keep them elsewhere.
          secrets: isApp ? null : secrets,
          isApp,
          hasRoutes: hasTanStack(server.config),
        });
      };
      if (isApp) {
        beforeListening(server, root, start);
        followFiles(server, root, writeOfApp);
      } else await start();
      return () => {
        server.middlewares.use((request, response, goOn) => {
          if (development) development.waitForSite(request, response).then(() => goOn(), goOn);
          else goOn();
        });
      };
    },
  };

  const isNoApp = ({ plugins }: UserConfig) => !hasOwnCloudflare(plugins, ours);

  /** Cloudflare's plugin writes its description of the Worker in the same moment, so this comes after it. */
  const describeSite: Plugin = {
    name: "pakshi:describe",
    apply: isNoApp,
    buildEnd() {
      if (!record) return;
      for (const id of this.getModuleIds()) inputs.add(id);
    },
    buildApp: {
      order: "post",
      async handler({ config }) {
        const folder = resolve(root, output);
        const added = await describeBuild(root, folder, (line) => config.logger.warn(line));
        if (record) {
          for (const id of added) inputs.add(id);
          await record(folder, inputs);
        }
      },
    },
  };

  /** The build of an app has the form that its framework gives it, so this looks at the site alone. */
  const checkSiteOfApp: Plugin = {
    name: "pakshi:check-app",
    apply: ({ plugins }, { command }) => command === "build" && hasOwnCloudflare(plugins, ours),
    async configResolved(config) {
      await checkApp(config.resolve.alias, {
        root: config.root,
        hasRoutes: hasTanStack(config),
        warn: (line) => config.logger.warn(line),
      });
    },
  };

  const ofCloudflare = pluginsIn(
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
  ).map((plugin): Plugin => ({ ...plugin, apply: isNoApp }));
  const ours = new Set<object>(ofCloudflare);

  return [
    joinSite,
    studioMenu(),
    handlerFiles(),
    pageFunctions(protectedActions),
    noServerFilesAsText(),
    guardBrowser(),
    checkPagesWithoutScripts(),
    ...ofCloudflare,
    describeSite,
    checkSiteOfApp,
  ];
}

/** The app's own configuration names the Runtime online, and here it has to have the same name. */
async function runtimeOfApp(root: string) {
  const { name } = await readOwnSite(root);
  if (name === undefined)
    throw new Error(
      'Pakshi doesn\'t know what this app is called on Cloudflare. Write pakshi.json with the name of its Worker, as in { "name": "my-app" }.',
    );
  return namesBeside(name).runtime;
}

/** Whether this file imports one of the modules, directly or through others. */
function isPartOf(file: string, modules: readonly EnvironmentModuleNode[]) {
  const seen = new Set(modules);
  // A set also goes through what is added on the way.
  for (const module of seen) {
    if (module.file === normalizePath(file)) return true;
    for (const importer of module.importers) seen.add(importer);
  }
  return false;
}

/**
 * Starts Pakshi for an app once its server listens. A framework can also open one for a moment while it
 * builds, as Astro does, and nobody ever visits that.
 */
function beforeListening(server: ViteDevServer, root: string, start: () => Promise<void>) {
  const listen = server.listen.bind(server);
  server.listen = async (...args) => {
    server.listen = listen;
    const { leftOut } = await handlersOfApp(root);
    const notLoaded = sayLeftOut(leftOut);
    if (notLoaded !== null) server.config.logger.warn(notLoaded);
    await start();
    return server.listen(...args);
  };
}

/** `src/pakshi.gen.ts` names files, and has the colours of the stylesheets in it. */
function followFiles({ watcher, config }: ViteDevServer, root: string, write: () => Promise<void>) {
  const src = `${normalizePath(root)}/src/`;
  const update = (path: string) => {
    const file = normalizePath(path);
    const isNamed =
      file.startsWith(`${src}handlers/`) ||
      file.startsWith(`${src}studio/`) ||
      file.startsWith(`${src}texts/`);
    if (!isNamed && !(file.startsWith(src) && file.endsWith(".css"))) return;
    write().catch((error: Error) => config.logger.error(`Pakshi: ${error.message}`));
  };
  for (const event of ["add", "unlink", "change"] as const) watcher.on(event, update);
}
