import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Share the app import and jsdom across rendered tests. Each mount owns its router and queries.
    isolate: false,
    maxWorkers: 1,
    projects: [
      { extends: true, test: { name: "unit", include: ["tests/unit/**/*.test.ts"] } },
      {
        extends: true,
        test: {
          name: "integration",
          environment: "jsdom",
          include: ["tests/integration/**/*.test.{ts,tsx}"],
          setupFiles: [fileURLToPath(import.meta.resolve("@repo/ui/test-setup"))],
        },
      },
    ],
  },
});
