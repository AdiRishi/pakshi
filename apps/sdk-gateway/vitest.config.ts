import { workerTests } from "@repo/testing/workers";

export default workerTests({
  main: "./src/index.ts",
  miniflare: { compatibilityDate: "2026-09-18", bindings: { ENVIRONMENT: "preview" } },
});
