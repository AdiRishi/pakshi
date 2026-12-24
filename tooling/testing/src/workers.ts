import { fileURLToPath } from "node:url";

import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export const workerTests = (options: Parameters<typeof cloudflareTest>[0]) =>
  defineConfig({
    plugins: [cloudflareTest(options)],
    test: {
      include: ["tests/integration/**/*.test.ts"],
      // Many of these run side by side, and a busy machine can hold one up for several seconds.
      testTimeout: 30_000,
      hookTimeout: 30_000,
      setupFiles: [fileURLToPath(new URL("./reset-storage.ts", import.meta.url))],
    },
  });
