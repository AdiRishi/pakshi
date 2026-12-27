import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { workerCompatibility } from "@repo/definition/hosting";
import { defineConfig } from "vitest/config";

/** `@repo/testing` depends on the kernel, so it can't supply this Worker. */
export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["tests/unit/**/*.test.ts"] } },
      {
        plugins: [
          cloudflareTest({
            main: "./tests/site-object.ts",
            miniflare: {
              ...workerCompatibility,
              durableObjects: { OBJECT: { className: "SiteObject", useSQLite: true } },
            },
          }),
        ],
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          testTimeout: 30_000,
        },
      },
    ],
  },
});
