import { workerTests } from "./src/workers.ts";

export default workerTests({
  miniflare: {
    compatibilityDate: "2026-09-18",
    d1Databases: ["DB"],
  },
});
