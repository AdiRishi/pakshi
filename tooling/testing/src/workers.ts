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
      // Otherwise a file that starts late gets all modules so far in one message, which can be larger
      // than the 32 MB that workerd takes.
      fsModuleCache: false,
      setupFiles: [fileURLToPath(import.meta.resolve("./reset-storage.ts"))],
    },
  });
