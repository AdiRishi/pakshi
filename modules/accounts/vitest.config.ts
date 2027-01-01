import { moduleTests } from "@repo/testing/workers";

const runtime = moduleTests({ miniflare: { r2Buckets: ["FILES"] } });

export default {
  ...runtime,
  test: { ...runtime.test, isolate: false },
};
