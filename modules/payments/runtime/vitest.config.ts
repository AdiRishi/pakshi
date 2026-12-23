import { workerTests } from "@repo/testing/workers";

export default workerTests({
  miniflare: {
    compatibilityDate: "2026-09-18",
    d1Databases: ["DB", "RESTORED"],
    r2Buckets: ["ATTEMPTS"],
  },
});
