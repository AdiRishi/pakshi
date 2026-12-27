import { defineConfig, mergeConfig } from "vitest/config";

import { moduleTests } from "./src/workers.ts";

export default defineConfig({
  test: {
    projects: [
      mergeConfig(moduleTests(), { test: { name: "worker" } }),
      { test: { name: "node", include: ["tests/node/**/*.test.ts"] } },
    ],
  },
});
