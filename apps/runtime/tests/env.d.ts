declare namespace Cloudflare {
  interface Env {
    readonly SITE: Fetcher;
    readonly DB: D1Database;
    readonly FILES: R2Bucket;
  }
  interface GlobalProps {
    readonly mainModule: typeof import("../src/worker.ts");
  }
}
