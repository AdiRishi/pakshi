import { fromPakshi, workerCompatibility } from "@repo/definition/hosting";
import { workerTests } from "@repo/testing/workers";
import { defineConfig, mergeConfig } from "vitest/config";

// Turbo builds this Worker before running tests. Direct Vitest runs need the current source.
const builtWorker = (name: string) => (process.env.TURBO_HASH ? `./dist/${name}.js` : undefined);

/** The Runtime Worker beside a site, with bindings of its own. */
const besideASite = (own: { readonly [name: string]: string }, main = "./src/worker.ts") =>
  workerTests({
    main,
    miniflare: {
      // Let workerd load the bundle directly so Vite doesn't transform it again.
      modulesRules: [
        { type: "ESModule", include: ["**/dist/local-worker.js", "**/dist/worker.js"] },
      ],
      durableObjects: { OBJECT: { className: "SiteObject", useSQLite: true } },
      r2Buckets: ["FILES"],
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

export default defineConfig({
  define: { LOCAL_BUILD: "true" },
  test: {
    projects: [
      // What sites and commands of other versions ask, compared with what is written down of it.
      { test: { name: "promise", include: ["tests/promise/**/*.test.ts"] } },
      mergeConfig(besideASite({ SIMULATED: "true" }, builtWorker("local-worker")), {
        test: {
          name: "simulated",
          exclude: ["tests/versions/**", "tests/cut-off/**", "tests/following/**"],
        },
      }),
      {
        ...besideASite({ SIMULATED: "preview" }, builtWorker("worker")),
        test: {
          ...besideASite({}).test,
          name: "preview",
          include: ["tests/preview/**/*.test.ts"],
        },
      },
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
      // One whose site is deployed by its owner, with a tool of their own.
      {
        ...besideASite({ FOLLOWS_SITE: "true" }),
        test: {
          ...besideASite({}).test,
          name: "following",
          include: ["tests/following/**/*.test.ts"],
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
