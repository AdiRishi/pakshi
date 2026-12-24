import { workerTests } from "@repo/testing/workers";

export default workerTests({
  main: "./tests/worker.ts",
  miniflare: {
    compatibilityDate: "2026-09-18",
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: ["DB"],
    r2Buckets: ["FILES"],
    images: { binding: "IMAGES" },
    ratelimits: { LIMITER: { namespace_id: "1", simple: { limit: 20, period: 60 } } },
    queueProducers: { JOBS: { queueName: "jobs" } },
    queueConsumers: {
      jobs: { maxBatchTimeout: 0, maxRetries: 2, deadLetterQueue: "jobs-dead" },
      "jobs-dead": { maxBatchTimeout: 0 },
    },
  },
});
