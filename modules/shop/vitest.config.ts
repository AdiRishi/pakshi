import { workerTests } from "@repo/testing/workers";
import { defineConfig } from "vitest/config";

const shop = workerTests({ miniflare: { r2Buckets: ["FILES"] } });

/** The rules are plain functions, and the rest needs a Worker with a database. */
export default defineConfig({
  test: {
    projects: [shop, { test: { name: "rules", include: ["tests/unit/**/*.test.ts"] } }],
  },
});
