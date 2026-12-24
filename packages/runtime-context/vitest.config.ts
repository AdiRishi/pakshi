import { workerTests } from "@repo/testing/workers";

export default workerTests({
  main: "./tests/worker.ts",
  miniflare: {
    compatibilityDate: "2026-09-18",
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: ["DB"],
    queueProducers: { JOBS: { queueName: "jobs" } },
    queueConsumers: {
      jobs: { maxBatchTimeout: 0, maxRetries: 2, retryDelay: 0, deadLetterQueue: "jobs-dead" },
      "jobs-dead": { maxBatchTimeout: 0 },
    },
  },
});
