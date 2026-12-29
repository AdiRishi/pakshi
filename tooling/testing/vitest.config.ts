import { defineConfig, mergeConfig } from "vitest/config";

import { moduleTests } from "./src/workers.ts";

export default defineConfig({
  test: {
    projects: [
      mergeConfig(moduleTests(), {
        test: {
          name: "worker",
          isolate: false,
          fileParallelism: false,
          sequence: { groupOrder: 1 },
          exclude: ["tests/integration/node/**"],
        },
      }),
      {
        test: {
          name: "node",
          include: ["tests/integration/node/**/*.test.ts", "tests/unit/**/*.test.ts"],
        },
      },
    ],
  },
});
