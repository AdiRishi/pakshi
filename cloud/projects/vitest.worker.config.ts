import { workerTests } from "@repo/testing/workers";

/** The other tests need Node's SQLite for a fake account. */
export default workerTests({
  miniflare: { compatibilityDate: "2026-12-01", compatibilityFlags: ["nodejs_compat"] },
});
