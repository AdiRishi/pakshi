import { workerTests } from "@repo/testing/workers";

export default workerTests({
  miniflare: {
    compatibilityDate: "2026-09-18",
    r2Buckets: ["ROUTES", "DRAFT_PREVIEWS"],
    serviceBindings: { LIVE: "live", DRAFT: "draft" },
    workers: ["live", "draft"].map((name) => ({
      name,
      compatibilityDate: "2026-09-18",
      modules: true,
      script: `export default {
        async fetch(request) {
          return Response.json({
            site: "${name}",
            cookie: request.headers.get("Cookie"),
            token: request.headers.get("X-Pakshi-Access"),
            body: await request.text()
          });
        }
      }`,
    })),
  },
});
