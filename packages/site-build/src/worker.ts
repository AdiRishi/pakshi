import { extname } from "node:path";

import { siteSettingName } from "@repo/protocol";
import type { ReleaseBuild } from "@repo/release-format";
import type { SiteWorker } from "@repo/site-callbacks/dispatch";
import { Miniflare } from "miniflare";

const types = new Map([
  [".js", "esm" as const],
  [".mjs", "esm" as const],
  [".cjs", "cjs" as const],
  [".wasm", "wasm" as const],
  [".txt", "text" as const],
  [".html", "text" as const],
  [".sql", "text" as const],
]);

/**
 * Refuses a built site that has jobs or staff actions, but no method to run them with. This runs
 * the site's own code, so it belongs on the developer's machine and never on a shared host.
 */
export async function checkSiteWorker({
  config,
  mainModule,
  modules,
  settings = {},
}: ReleaseBuild) {
  if (!config.site) return;
  const worker = {
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
  };
  const site = new Miniflare({
    cf: false,
    enableDevRegistry: false,
    host: "127.0.0.1",
    port: 0,
    workers: [
      {
        config: {
          ...worker,
          name: "check",
          manifest: {
            mainModule: "check.mjs",
            modulesRoot: process.cwd(),
            modules: { "check.mjs": { type: "esm", contents: "export default {};" } },
          },
          env: { SITE: { type: "worker", worker: "site" } },
        },
      },
      {
        config: {
          ...worker,
          name: "site",
          manifest: {
            mainModule,
            modulesRoot: process.cwd(),
            modules: Object.fromEntries(
              modules.map(({ path, bytes }) => [
                path,
                { type: types.get(extname(path)) ?? "data", contents: new Uint8Array(bytes) },
              ]),
            ),
          },
          env: Object.fromEntries(
            Object.keys(settings).map((name) => [
              siteSettingName(name),
              { type: "text", value: "Not set during a build" },
            ]),
          ),
        },
        dev: {
          outboundService: {
            type: "fetcher",
            handler() {
              throw new Error("No outbound requests during a build.");
            },
          },
        },
      },
    ],
  });
  try {
    const { SITE } = await site.getBindings<{ SITE: SiteWorker }>("check");
    await SITE.pakshi({ handler: "check", input: null });
  } catch (error) {
    // The site lacks the real values of its settings here, so another failure proves nothing.
    if (String(error).includes("does not implement the method"))
      throw new Error(
        "The Runtime cannot run this site's jobs or staff actions. Add the pakshi method to the default WorkerEntrypoint in src/worker.ts. See pnpm exec pakshi docs jobs.",
        { cause: error },
      );
  } finally {
    // This repeats the error if the site could not start.
    await site.dispose().catch(() => undefined);
  }
}
