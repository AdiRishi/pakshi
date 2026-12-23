import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Each test starts, and often restarts, a complete local Cloudflare stack.
    testTimeout: 30_000,
    expect: { poll: { timeout: 10_000 } },
  },
});
