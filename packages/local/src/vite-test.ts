import { fileURLToPath } from "node:url";

import { cloudflareTest, getRunnerName } from "@cloudflare/vitest-plugin";
import { addedModulesFile, fromPakshi, workerCompatibility } from "@repo/definition/hosting";
import type { Plugin } from "vite";
import type {} from "vitest/config";

import { modulesOfSite } from "./added-modules.ts";
import { runtimeWorker } from "./bundled-runtime.ts";
import { handlerFiles, handlerFilesGlob } from "./handler-files.ts";
import { pageFunctions } from "./page-functions.ts";
import { registerForTest } from "./register.ts";
import { nothingLeaves, simulatedTexts } from "./runtime.ts";
import { studioGlob, studioMenu } from "./studio-menu.ts";

const setup = "virtual:pakshi/test-setup";
/** `pakshi/testing` finds the site's pages here, because only Vite can load them. */
const setupCode = `
import { env } from "cloudflare:workers";
import { getResponseHeaders } from "@tanstack/react-start/server";
import { createServerEntry } from "@tanstack/react-start/server-entry";
import handler from "virtual:tanstack-start-server-entry";

import.meta.glob("${handlerFilesGlob}", { eager: true });
const studio = ${studioGlob};
const texts = import.meta.glob("/src/texts/*.json", { eager: true, import: "default" });
const serverFunctions = process.env.TSS_SERVER_FN_BASE;
globalThis[Symbol.for("pakshi/testing")] = { handler, serverFunctions, studio, texts, createServerEntry, getResponseHeaders, bindings: env };
`;

const runtime = "pakshi-runtime";
const shared = { SITE_ADDRESS: "https://site.test" };
/** The test's Worker leaves the files for its keys in the Runtime's bucket. */
const storage = { r2Buckets: { FILES: "files" } };

/** Vitest runs a site in Cloudflare's own runtime, with its handlers and pages, beside Pakshi's Runtime. */
export function testPlugins(): Plugin[] {
  let testWorker = "";
  let root = "";
  return [
    studioMenu(),
    handlerFiles(),
    ...pageFunctions(),
    {
      name: "pakshi:test",
      enforce: "pre",
      config: () => ({
        test: {
          setupFiles: [setup],
          testTimeout: 30_000,
          hookTimeout: 30_000,
          // TanStack Start only knows the server functions that it has compiled itself in this run.
          fsModuleCache: false,
          // Vitest empties every stylesheet, and React warns of a link without an address.
          css: { include: [/\?(?:.*&)?url(?:&|$)/u] },
        },
      }),
      configResolved: (config) => registerForTest(config.root),
      configureVitest({ project }) {
        testWorker = getRunnerName(project);
        root = project.config.root;
      },
      resolveId: (id) => (id.endsWith(setup) ? `\0${setup}` : undefined),
      load: (id) => (id === `\0${setup}` ? setupCode : undefined),
    },
    cloudflareTest(async () => ({
      verbose: false,
      main: fileURLToPath(new URL("./test-worker.js", import.meta.url)),
      miniflare: {
        ...workerCompatibility,
        ...storage,
        bindings: shared,
        serviceBindings: { PAKSHI: { name: runtime, props: { door: "site" } }, RUNTIME: runtime },
        workflows: { WORKFLOWS: { name: "workflows", className: "Workflows" } },
        workers: [
          {
            name: runtime,
            ...workerCompatibility,
            modules: [
              { type: "ESModule", path: "worker.js", contents: await runtimeWorker() },
              {
                type: "ESModule",
                path: addedModulesFile,
                contents: (await modulesOfSite(root)).code,
              },
            ],
            ...storage,
            durableObjects: { OBJECT: { className: "SiteObject", useSQLite: true } },
            images: { binding: "IMAGES" },
            bindings: { ...simulatedTexts, ...shared, STUDIO_ADDRESS: "https://studio.test" },
            serviceBindings: { SITE: { name: testWorker, props: fromPakshi } },
            outboundService: nothingLeaves,
          },
        ],
      },
    })),
  ];
}
