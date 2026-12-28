import { moduleTests } from "@repo/testing/workers";
import { defineConfig } from "vitest/config";

const files = moduleTests({
  miniflare: {
    r2Buckets: ["FILES"],
    images: { binding: "IMAGES" },
  },
});

export default defineConfig({
  test: {
    projects: [files, { test: { name: "unit", include: ["tests/unit/**/*.test.ts"] } }],
  },
});
