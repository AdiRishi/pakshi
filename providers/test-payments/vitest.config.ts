import { workerTests } from "@repo/testing/workers";

export default workerTests({
  remoteBindings: false,
  miniflare: {
    compatibilityDate: "2026-09-18",
    d1Databases: ["DB", "OTHER"],
    r2Buckets: ["ATTEMPTS"],
    outboundService() {
      throw new Error("Test payments cannot send network requests.");
    },
  },
});
