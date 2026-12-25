import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/*.test.ts"],
    // Each test has an account of its own, and a deployment waits some seconds in between.
    sequence: { concurrent: true },
    testTimeout: 60_000,
  },
});
