import { workerTests } from "@repo/testing/workers";
import { defineConfig } from "vitest/config";

const engine = workerTests({
  main: "./tests/worker.ts",
  miniflare: {
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: ["DB"],
  },
});

/** The rules are plain functions, and the engine needs a Worker with a database. */
export default defineConfig({
  test: {
    projects: [engine, { test: { name: "rules", include: ["tests/unit/**/*.test.ts"] } }],
  },
});
