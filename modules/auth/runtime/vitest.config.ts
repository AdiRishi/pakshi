import { workerTests } from "@repo/testing/workers";

export default workerTests({
  miniflare: {
    compatibilityDate: "2026-09-18",
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: ["DB"],
    r2Buckets: ["FILES"],
    images: { binding: "IMAGES" },
    ratelimits: { LIMITER: { namespace_id: "1", simple: { limit: 20, period: 60 } } },
  },
});
