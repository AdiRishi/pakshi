import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/*.test.ts"],
    // Some of them deploy a site a few hundred times.
    testTimeout: 120_000,
  },
});
