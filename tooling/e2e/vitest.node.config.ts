import { defineConfig } from "vitest/config";

/** The tests that start Pakshi's Runtime as `vite dev` does, from Node. */
export default defineConfig({
  test: { include: ["tests/node/**/*.test.ts"], testTimeout: 30_000, hookTimeout: 30_000 },
});
