import { workerTests } from "@repo/testing/workers";
import { defineConfig } from "vitest/config";

const worker = workerTests({ miniflare: { r2Buckets: ["BUILDS"] } });

export default defineConfig({
  test: {
    projects: [
      {
        test: { name: "node", include: ["tests/unit/**/*.test.ts", "tests/integration/*.test.ts"] },
      },
      { ...worker, test: { ...worker.test, include: ["tests/integration/worker/**/*.test.ts"] } },
    ],
  },
});
