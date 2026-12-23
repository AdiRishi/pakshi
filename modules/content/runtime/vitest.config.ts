import { workerTests } from "@repo/testing/workers";

export default workerTests({
  miniflare: {
    compatibilityDate: "2026-09-18",
    d1Databases: ["DB"],
    r2Buckets: ["MEDIA"],
    serviceBindings: { TRANSFORM: "walk-leaders" },
    workers: [
      {
        name: "walk-leaders",
        compatibilityDate: "2026-09-18",
        modules: true,
        script: `import { WorkerEntrypoint } from "cloudflare:workers";
        export default class WalkLeaders extends WorkerEntrypoint {
          transform({ id, records }) {
            if (this.env.DB) throw new Error("Site code has database access");
            if (id === "invalid") return records.map(({ id }) => ({ id, match: "Jo", sql: "DELETE FROM content_entries" }));
            return records.toReversed().map(({ id, value, ...extra }) => {
              if (Object.keys(extra).length) throw new Error("Unexpected draft data");
              return { id, match: value?.name?.trim() || null };
            });
          }
        }`,
      },
    ],
  },
});
