import { defineConfig } from "vitest/config";

/** For packages whose tests start servers and commands, which take their time on a busy machine. */
export const nodeTests = defineConfig({ test: { testTimeout: 30_000, hookTimeout: 30_000 } });
