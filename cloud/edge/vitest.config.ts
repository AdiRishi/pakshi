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
    workflows: {
      BACKUPS: { name: "backups", className: "NightlyBackup" },
      WORKFLOWS: { name: "workflows", className: "ProjectWorkflow" },
    },
    r2Buckets: ["FILES", "BUILDS"],
    ratelimits: {
      LIVE_BURST: { namespace_id: "10", simple: { limit: 600, period: 60 } },
      PREVIEW_BURST: { namespace_id: "11", simple: { limit: 120, period: 60 } },
      BURST_REPORTS: { namespace_id: "12", simple: { limit: 1, period: 60 } },
    },
    bindings: { TRAFFIC: "observe", INSTALLATION: "try", EMAIL_DOMAIN: "mail.sites.example" },
    // The binding refuses any other sender, so a test sees that a project sends under its own name.
    email: {
      send_email: [
        {
          name: "EMAIL",
          allowed_sender_addresses: ["emails@mail.sites.example", "songs@mail.sites.example"],
        },
      ],
    },
    serviceBindings: {
      WORKFLOW_USAGE: "workflow-usage",
      RUNTIMES: "runtimes",
      PREVIEWS: "previews",
    },
    workers: [
      {
        name: "workflow-usage",
        ...workerCompatibility,
        modules: [
          { type: "ESModule", path: "index.js", contents: read("./tests/workflow-usage.js") },
        ],
        r2Buckets: ["BUILDS"],
      },
      {
        name: "previews",
        ...workerCompatibility,
        modules: [{ type: "ESModule", path: "index.js", contents: read("./tests/previews.js") }],
        r2Buckets: ["BUILDS"],
      },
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
          STRIPE_ACCOUNT: "acct_fixture",
          STRIPE_SECRET_KEY: "sk_test_fixture",
          STRIPE_WEBHOOK_SECRET: "fixture",
          SITE_ADDRESS: "https://walks.sites.example",
          STUDIO_ADDRESS: "https://walks--studio.sites.example",
        },
      },
    ],
  },
});
