import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { workerCompatibility } from "@repo/definition";
import { workerTests } from "@repo/testing/workers";

const read = (file: string) => readFileSync(fileURLToPath(import.meta.resolve(file)), "utf8");

export default workerTests({
  main: "./src/worker.ts",
  miniflare: {
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    kvNamespaces: ["DIRECTORY"],
    durableObjects: { USAGE: { className: "Usage", useSQLite: true } },
    queueProducers: { JOBS: "jobs" },
    workflows: { WORKFLOWS: { name: "workflows", className: "ProjectWorkflow" } },
    d1Databases: { DB: "walks", SEARCH: "search-of-walks" },
    serviceBindings: { RUNTIMES: "runtimes" },
    workers: [
      {
        name: "runtimes",
        ...workerCompatibility,
        modules: [
          { type: "ESModule", path: "index.js", contents: read("./tests/runtimes.js") },
          { type: "ESModule", path: "runtime.js", contents: read("@repo/runtime-worker") },
        ],
        d1Databases: { DB: "walks", SEARCH: "search-of-walks" },
        r2Buckets: ["FILES"],
        images: { binding: "IMAGES" },
        queueProducers: { JOBS: "jobs-of-walks" },
        bindings: {
          PAKSHI_SECRET: "shared",
          PAKSHI_KEY: "a key for tests that is long enough",
          SITE_ADDRESS: "https://walks.sites.example",
          STUDIO_ADDRESS: "https://walks.studio.example",
          PAKSHI_VERSION: "test",
        },
      },
    ],
  },
});
