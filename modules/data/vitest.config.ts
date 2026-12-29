import { moduleTests } from "@repo/testing/workers";

const config = moduleTests({ miniflare: { r2Buckets: ["FILES"] } });

export default {
  ...config,
  test: { ...config.test, isolate: false, maxWorkers: 3 },
};
