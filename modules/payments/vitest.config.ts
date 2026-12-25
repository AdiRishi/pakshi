import { workerTests } from "@repo/testing/workers";
import { defineConfig } from "vitest/config";

const engine = workerTests({ miniflare: { d1Databases: ["DB"] } });

/** The rules are plain functions, and the engine needs a Worker with a database. */
export default defineConfig({
  test: {
    projects: [engine, { test: { name: "rules", include: ["tests/unit/**/*.test.ts"] } }],
  },
});
