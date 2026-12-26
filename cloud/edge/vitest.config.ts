import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { workerCompatibility } from "@repo/definition/hosting";
import { workerTests } from "@repo/testing/workers";

const read = (file: string) => readFileSync(fileURLToPath(import.meta.resolve(file)), "utf8");

export default workerTests({
  main: "./src/worker.ts",
  miniflare: {
    kvNamespaces: ["DIRECTORY"],
    durableObjects: { USAGE: { className: "Usage", useSQLite: true } },
    workflows: { WORKFLOWS: { name: "workflows", className: "ProjectWorkflow" } },
    r2Buckets: ["FILES", "BUILDS"],
    bindings: { INSTALLATION: "try", EMAIL_ADDRESS: "sites@sites.example", EMAILS_A_DAY: 2 },
    email: { send_email: [{ name: "EMAIL" }] },
    serviceBindings: { RUNTIMES: "runtimes" },
    workers: [
      {
        name: "runtimes",
        ...workerCompatibility,
        modules: [
          { type: "ESModule", path: "index.js", contents: read("./tests/runtimes.js") },
          {
            type: "ESModule",
            path: "runtime.js",
            contents: read("@repo/runtime-bundle/worker.js"),
          },
          {
            type: "ESModule",
            path: "added-modules.js",
            contents: read("@repo/runtime-bundle/added-modules.js"),
          },
        ],
        durableObjects: { OBJECT: { className: "SiteObject", useSQLite: true } },
        r2Buckets: ["FILES"],
        images: { binding: "IMAGES" },
        bindings: {
          SITE_ADDRESS: "https://walks.sites.example",
          STUDIO_ADDRESS: "https://walks.studio.example",
        },
      },
    ],
  },
});
