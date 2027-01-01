import { configDefaults, defineConfig } from "vitest/config";

const unit = "tests/unit/**/*.test.{ts,tsx}";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: [unit] } },
      {
        extends: "./vite.config.ts",
        test: { name: "site", exclude: [...configDefaults.exclude, unit] },
      },
    ],
  },
});
