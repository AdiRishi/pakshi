import { moduleTests } from "@repo/testing/workers";
import { defineConfig } from "vitest/config";

const runtime = moduleTests();
const sql = "tests/integration/basin.test.ts";

export default defineConfig({
  test: {
    projects: [
      { ...runtime, test: { ...runtime.test, exclude: [sql] } },
      { test: { name: "sql", include: [sql] } },
    ],
  },
});
