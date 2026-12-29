import { moduleTests } from "@repo/testing/workers";
import { defineConfig } from "vitest/config";

const workers = () => moduleTests({ miniflare: { r2Buckets: ["FILES"] } });
const engine = workers();
const stories = workers();
const node = "tests/integration/node/**/*.test.ts";
const replay = "tests/integration/stopped-*.test.ts";

export default defineConfig({
  test: {
    maxWorkers: 3,
    projects: [
      { ...engine, test: { ...engine.test, exclude: [node, replay], isolate: false } },
      // The interruption stories reset all Worker storage between stop positions.
      {
        ...stories,
        test: { ...stories.test, name: "replay", include: [replay] },
      },
      { test: { name: "rules", include: ["tests/unit/**/*.test.ts"], isolate: false } },
      { test: { name: "provider", include: [node] } },
    ],
  },
});
