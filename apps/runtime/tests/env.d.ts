declare namespace Cloudflare {
  interface Env {
    readonly SITE: Fetcher;
    readonly DB: D1Database;
  }
  interface GlobalProps {
    readonly mainModule: typeof import("../src/worker.ts");
  }
}
