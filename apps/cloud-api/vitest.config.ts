import { workerTests } from "@repo/testing/workers";

export default workerTests({
  miniflare: {
    compatibilityDate: "2026-09-18",
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: ["STAFF_DB"],
    r2Buckets: ["RELEASES", "DRAFT_PREVIEWS", "PRODUCTION_WORKFLOW_CODE", "PREVIEW_WORKFLOW_CODE"],
    serviceBindings: { SCHEDULED: "scheduled" },
    workers: [
      {
        name: "scheduled",
        compatibilityDate: "2026-09-18",
        modules: true,
        script: `import { WorkerEntrypoint } from "cloudflare:workers";
        export default class Scheduler extends WorkerEntrypoint {
          async deliver(invoke, input) {
            await invoke(input);
          }
          async publish(actors, allowed) {
            const published = [];
            for (const actor of actors) {
              if (await allowed(actor)) published.push(actor);
            }
            return published;
          }
        }`,
      },
    ],
  },
});
