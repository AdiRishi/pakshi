import { moduleTests } from "@repo/testing/workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      moduleTests({ miniflare: { r2Buckets: ["FILES"] } }),
      { test: { name: "writing", include: ["tests/unit/**/*.test.ts"] } },
    ],
  },
});
