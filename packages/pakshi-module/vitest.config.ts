import { workerTests } from "@repo/testing/workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "package", include: ["tests/*.test.ts", "tests/promise/*.test.ts"] } },
      workerTests({ miniflare: { r2Buckets: ["FILES"] } }),
    ],
  },
});
