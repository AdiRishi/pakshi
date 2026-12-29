import { moduleTests } from "@repo/testing/workers";
import { defineConfig } from "vitest/config";

const shop = moduleTests({ miniflare: { r2Buckets: ["FILES"] } });

/** Each shop has its own database and invoice archive in the shared Worker. */
export default defineConfig({
  test: {
    maxWorkers: 3,
    projects: [
      { ...shop, test: { ...shop.test, isolate: false } },
      { test: { name: "rules", include: ["tests/unit/**/*.test.ts"] } },
    ],
  },
});
