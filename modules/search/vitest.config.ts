import { workerTests } from "@repo/testing/workers";

export default workerTests({
  main: "./tests/worker.ts",
  miniflare: {
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: ["DB", "SEARCH"],
    r2Buckets: ["FILES"],
    images: { binding: "IMAGES" },
  },
});
