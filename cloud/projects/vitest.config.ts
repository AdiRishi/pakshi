import { workerTests } from "@repo/testing/workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "node",
          include: ["tests/*.test.ts"],
          // Some of them deploy a site a few hundred times.
          testTimeout: 120_000,
        },
      },
      workerTests({ miniflare: { r2Buckets: ["BUILDS"] } }),
    ],
  },
});
