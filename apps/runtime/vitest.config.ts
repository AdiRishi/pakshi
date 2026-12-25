import { workerTests } from "@repo/testing/workers";
import { defineConfig, mergeConfig } from "vitest/config";

/** The Runtime Worker beside a site, with bindings of its own. */
const besideASite = (own: { readonly [name: string]: string }) =>
  workerTests({
    main: "./src/worker.ts",
    miniflare: {
      compatibilityDate: "2026-12-01",
      compatibilityFlags: ["nodejs_compat"],
      d1Databases: ["DB"],
      r2Buckets: ["FILES"],
      images: { binding: "IMAGES" },
      bindings: {
        ...own,
        PAKSHI_SECRET: "shared",
        PAKSHI_KEY: "a key for tests that is long enough",
        SITE_ADDRESS: "https://site.example",
        STUDIO_ADDRESS: "https://studio.example",
        PAKSHI_VERSION: "test",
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

export default defineConfig({
  test: {
    projects: [
      mergeConfig(besideASite({ SIMULATED: "true" }), { test: { name: "simulated" } }),
      // One that would talk to the real companies.
      {
        ...besideASite({ STRIPE_ACCOUNT: "acct_1" }),
        test: {
          ...besideASite({}).test,
          name: "deployed",
          include: ["tests/deployed/**/*.test.ts"],
        },
      },
    ],
  },
});
