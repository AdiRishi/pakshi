import { defineConfig } from "@playwright/test";

const guides = "guides.spec.ts";

/** What each machine in CI runs. The guides take as long as all the other tests together. */
const parts = [
  { testMatch: guides, shard: { current: 1, total: 2 } },
  { testMatch: guides, shard: { current: 2, total: 2 } },
  { testIgnore: guides, shard: { current: 1, total: 2 } },
  { testIgnore: guides, shard: { current: 2, total: 2 } },
];

export default defineConfig(
  {
    testDir: "./tests/e2e",
    fullyParallel: true,
    workers: 2,
    timeout: 90_000,
    use: {
      browserName: "chromium",
      // Traces capture staff authorization headers, invitation links and passwords.
      trace: "off",
      screenshot: "only-on-failure",
    },
  },
  parts[Number(process.env.E2E_PART) - 1] ?? {},
);
