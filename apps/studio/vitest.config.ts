import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    isolate: false,
    projects: [
      { extends: true, test: { name: "unit", include: ["tests/unit/**/*.test.ts"] } },
      {
        extends: true,
        test: {
          name: "integration",
          environment: "jsdom",
          include: ["tests/integration/**/*.test.{ts,tsx}"],
          setupFiles: [import.meta.resolve("@repo/ui/test-setup")],
        },
      },
    ],
  },
});
