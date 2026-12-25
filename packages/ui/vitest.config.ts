import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.tsx"],
    setupFiles: ["tests/setup.ts"],
    // Starting jsdom takes longer than all the tests, so the files share one.
    isolate: false,
    maxWorkers: 1,
  },
});
