import { nodeTests } from "@repo/testing/node";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    ...nodeTests.test,
    // Share the Miniflare and Vite imports. Each school still gets its own Runtime.
    isolate: false,
    maxWorkers: 1,
  },
});
