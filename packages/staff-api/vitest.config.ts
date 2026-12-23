import { workerTests } from "@repo/testing/workers";

export default workerTests({
  miniflare: {
    compatibilityDate: "2026-09-18",
    compatibilityFlags: ["nodejs_compat", "fetch_redirect_error"],
    d1Databases: ["DB"],
    r2Buckets: ["ATTEMPTS"],
  },
});
