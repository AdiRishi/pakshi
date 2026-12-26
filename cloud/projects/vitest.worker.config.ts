import { workerTests } from "@repo/testing/workers";

/** The other tests need Node's SQLite for a fake account. */
export default workerTests({ miniflare: { r2Buckets: ["BUILDS"] } });
