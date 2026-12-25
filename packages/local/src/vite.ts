import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { cloudflare } from "@cloudflare/vite-plugin";
import type { EnvironmentModuleNode, Plugin, PluginOption } from "vite";

import { describeBuild } from "./describe.ts";
import { develop } from "./develop.ts";
import { localRuntimeName } from "./runtime.ts";

const entry = "virtual:pakshi/worker";
const entryCode = `
import { createSiteWorker } from "pakshi/worker";
import handler from "@tanstack/react-start/server-entry";
import { site } from "/src/site.ts";

import.meta.glob("/src/handlers/**/*.{ts,tsx}", { eager: true });

export default createSiteWorker({ site, handler });
`;

const output = ".cloudflare/output/v1";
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
  // A site in development and its Runtime share it. A deployment gives both another one.
  const secret = randomBytes(32).toString("hex");
  let isBuild = false;
  let root = process.cwd();

  const joinSite: Plugin = {
    name: "pakshi",
    enforce: "pre",
    config(_, { command }) {
      isBuild = command === "build";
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
      await develop(server, await readFile(runtimeWorker, "utf8"), secret);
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
      persistState: false,
      remoteBindings: false,
      config: ({ worker, ...rest }) => ({
        ...rest,
        worker: {
          ...worker,
          name: "pakshi-site",
          entrypoint: entry,
          compatibilityDate: "2026-12-01",
          compatibilityFlags: ["nodejs_compat"],
          env: {
            ASSETS: { type: "assets" },
            PAKSHI: { type: "worker", worker: localRuntimeName, exportName: "SiteApi" },
            ...(!isBuild && { PAKSHI_SECRET: text(secret) }),
          },
        },
      }),
    }),
  ];
}

/** The build puts the Runtime Worker beside this file. */
const runtimeWorker = fileURLToPath(new URL("./runtime-worker.js", import.meta.url));
