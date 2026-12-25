import { workerTests } from "@repo/testing/workers";

export default workerTests({
  main: "./src/worker.ts",
  miniflare: {
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    kvNamespaces: ["DIRECTORY"],
    durableObjects: { EMAIL_COUNTS: { className: "EmailCount", useSQLite: true } },
  },
});
