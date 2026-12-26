import { defineConfig, mergeConfig } from "vitest/config";

import { workerTests } from "./src/workers.ts";

export default defineConfig({
  test: {
    projects: [
      mergeConfig(workerTests(), { test: { name: "worker" } }),
      { test: { name: "node", include: ["tests/node/**/*.test.ts"] } },
    ],
  },
});
