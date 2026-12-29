import { moduleTests } from "@repo/testing/workers";
import { defineConfig } from "vitest/config";

const invoices = moduleTests({ miniflare: { r2Buckets: ["FILES"] } });

/** The rules are plain functions, and the rest needs a Worker with a database and a bucket. */
export default defineConfig({
  test: {
    projects: [
      { ...invoices, test: { ...invoices.test, isolate: false } },
      { test: { name: "rules", include: ["tests/unit/**/*.test.ts"] } },
    ],
  },
});
