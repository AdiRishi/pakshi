import { fromPakshi, workerCompatibility } from "@repo/definition/hosting";
import { workerTests } from "@repo/testing/workers";
import { defineConfig, mergeConfig } from "vitest/config";

// Turbo builds this Worker before running tests. Direct Vitest runs need the current source.
const builtWorker = (name: string) =>
  process.env.TURBO_HASH ? `./dist/${name}.js` : "./src/worker.ts";

/** The Runtime Worker beside a site, with bindings of its own. */
function besideASite(
  name: string,
  folder: string,
  own: Readonly<Record<string, string>>,
  main = builtWorker("worker"),
) {
  const config = workerTests({
    main,
    miniflare: {
      // Let workerd load the bundle directly so Vite doesn't transform it again.
      modulesRules: [
        { type: "ESModule", include: ["**/dist/local-worker.js", "**/dist/worker.js"] },
      ],
      durableObjects: { OBJECT: { className: "SiteObject", useSQLite: true } },
      r2Buckets: name === "deployed" ? ["FILES", "DEPLOYERS"] : ["FILES"],
      images: { binding: "IMAGES" },
      bindings: {
        ...own,
        SITE_ADDRESS: "https://site.example",
        STUDIO_ADDRESS: "https://studio.example",
      },
      ...(own["SIMULATED"] === "preview" && { outboundService: "site" }),
      serviceBindings: { SITE: { name: "site", props: fromPakshi } },
      workers: [
        {
          name: "site",
          modules: true,
          ...workerCompatibility,
          scriptPath: "./tests/site.mjs",
        },
      ],
    },
  });
  return mergeConfig(
    { ...config, test: { ...config.test, name, include: [`tests/${folder}/**/*.test.ts`] } },
    { test: { isolate: false, setupFiles: ["./tests/support/reset-site.ts"] } },
  );
}

export default defineConfig({
  define: { LOCAL_BUILD: "true" },
  test: {
    projects: [
      { test: { name: "unit", include: ["tests/unit/**/*.test.ts"] } },
      // What sites and commands of other versions ask, compared with what is written down of it.
      { test: { name: "promise", include: ["tests/promise/**/*.test.ts"] } },
      besideASite("simulated", "integration", { SIMULATED: "true" }, builtWorker("local-worker")),
      besideASite("preview", "preview", { SIMULATED: "preview" }),
      besideASite("two versions", "versions", {}, "./tests/two-versions.ts"),
      besideASite("cut off", "cut-off", {}, "./tests/cut-off.ts"),
      besideASite("following", "following", { FOLLOWS_SITE: "true" }),
      besideASite("deployed", "deployed", { STRIPE_ACCOUNT: "acct_1", BIRDPAY_KEY: "right" }),
    ],
  },
});
