declare namespace Cloudflare {
  interface Env {
    readonly SITE: Fetcher;
    readonly OBJECT: DurableObjectNamespace;
    readonly FILES: R2Bucket;
    readonly PAKSHI_KEY: string;
  }
  interface GlobalProps {
    readonly mainModule: typeof import("../src/worker.ts");
  }
}
