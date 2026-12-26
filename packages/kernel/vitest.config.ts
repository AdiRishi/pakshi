import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { workerCompatibility } from "@repo/definition/hosting";
import { defineConfig } from "vitest/config";

/** `@repo/testing` stands on this package, so it can't help here. */
export default defineConfig({
  plugins: [
    cloudflareTest({
      main: "./tests/site-object.ts",
      miniflare: {
        ...workerCompatibility,
        durableObjects: { OBJECT: { className: "SiteObject", useSQLite: true } },
      },
    }),
  ],
  test: { setupFiles: ["./tests/reset-storage.ts"], testTimeout: 30_000 },
});
