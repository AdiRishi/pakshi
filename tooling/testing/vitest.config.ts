import { workerTests } from "./src/workers.ts";

export default workerTests({ miniflare: { d1Databases: ["DB"] } });
