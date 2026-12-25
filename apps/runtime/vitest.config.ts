import { workerTests } from "@repo/testing/workers";

export default workerTests({
  main: "./src/worker.ts",
  miniflare: {
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: ["DB"],
    r2Buckets: ["FILES"],
    images: { binding: "IMAGES" },
    bindings: {
      PAKSHI_SECRET: "shared",
      PAKSHI_KEY: "a key for tests that is long enough",
      SITE_ADDRESS: "https://site.example",
      DEPLOY_TOKEN: "deployer",
      PAKSHI_VERSION: "test",
      SIMULATED: "true",
    },
    serviceBindings: { SITE: "site" },
    workers: [
      {
        name: "site",
        modules: true,
        compatibilityDate: "2026-12-01",
        d1Databases: { SEEN: "seen" },
        scriptPath: "./tests/site.mjs",
      },
    ],
  },
});
