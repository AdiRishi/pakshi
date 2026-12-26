import { workerCompatibility } from "@repo/definition/hosting";
import { workerTests } from "@repo/testing/workers";
import { defineConfig, mergeConfig } from "vitest/config";

/** The Runtime Worker beside a site, with bindings of its own. */
const besideASite = (own: { readonly [name: string]: string }, main = "./src/worker.ts") =>
  workerTests({
    main,
    miniflare: {
      durableObjects: { OBJECT: { className: "SiteObject", useSQLite: true } },
      r2Buckets: ["FILES"],
      images: { binding: "IMAGES" },
      bindings: {
        ...own,
        PAKSHI_SECRET: "shared",
        PAKSHI_KEY: "a key for tests that is long enough",
        SITE_ADDRESS: "https://site.example",
        STUDIO_ADDRESS: "https://studio.example",
      },
      serviceBindings: { SITE: "site" },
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

export default defineConfig({
  test: {
    projects: [
      mergeConfig(besideASite({ SIMULATED: "true" }), {
        test: { name: "simulated", exclude: ["tests/versions/**", "tests/cut-off/**"] },
      }),
      // A Runtime Worker with two versions of the Runtime, as during a deployment.
      {
        ...besideASite({}, "./tests/two-versions.ts"),
        test: {
          ...besideASite({}).test,
          name: "two versions",
          include: ["tests/versions/**/*.test.ts"],
        },
      },
      // One whose object starts again in the middle of a request.
      {
        ...besideASite({}, "./tests/cut-off.ts"),
        test: {
          ...besideASite({}).test,
          name: "cut off",
          include: ["tests/cut-off/**/*.test.ts"],
        },
      },
      // One that would talk to the real companies.
      {
        ...besideASite({ STRIPE_ACCOUNT: "acct_1", BIRDPAY_KEY: "right" }),
        test: {
          ...besideASite({}).test,
          name: "deployed",
          include: ["tests/deployed/**/*.test.ts"],
        },
      },
    ],
  },
});
