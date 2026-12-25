declare namespace Cloudflare {
  interface Env {
    readonly SITE: Fetcher;
  }
  interface GlobalProps {
    readonly mainModule: typeof import("../src/worker.ts");
  }
}
