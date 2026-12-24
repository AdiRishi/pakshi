import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  // One browser at a time. CI splits the tests evenly over several machines.
  fullyParallel: true,
  workers: 1,
  timeout: 90_000,
  use: {
    browserName: "chromium",
    // Traces capture staff authorization headers, invitation links and passwords.
    trace: "off",
    screenshot: "only-on-failure",
  },
});
