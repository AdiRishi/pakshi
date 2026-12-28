import { moduleTests } from "@repo/testing/workers";
import { defineConfig } from "vitest/config";

const runtime = moduleTests({ miniflare: { r2Buckets: ["FILES"] } });

export default defineConfig({
  test: {
    projects: [
      { ...runtime, test: { ...runtime.test, isolate: false } },
      { test: { name: "writing", isolate: false, include: ["tests/unit/**/*.test.ts"] } },
    ],
  },
});
