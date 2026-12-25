import { defineConfig } from "vitest/config";

// Some tests stop a deployment or a restore at every request, and CI has slow machines.
export default defineConfig({ test: { testTimeout: 30_000 } });
