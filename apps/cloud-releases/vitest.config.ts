import { workerTests } from "@repo/testing/workers";

export default workerTests({
  main: "./src/index.ts",
  miniflare: {
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    durableObjects: { PROJECTS: "ProjectReleases" },
  },
});
