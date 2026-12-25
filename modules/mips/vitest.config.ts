import { workerTests } from "@repo/testing/workers";

export default workerTests({
  miniflare: { compatibilityDate: "2026-12-01", compatibilityFlags: ["nodejs_compat"] },
});
