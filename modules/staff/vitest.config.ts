import { workerTests } from "@repo/testing/workers";

export default workerTests({ miniflare: { d1Databases: ["DB"] } });
