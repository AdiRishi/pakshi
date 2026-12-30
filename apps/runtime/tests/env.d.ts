declare namespace Cloudflare {
  interface Env {
    readonly SIMULATED?: string;
    readonly SITE: Fetcher;
    readonly OBJECT: DurableObjectNamespace;
    readonly FILES: R2Bucket;
    readonly DEPLOYERS?: R2Bucket;
  }
  interface GlobalProps {
    readonly mainModule: typeof import("../src/worker.ts");
  }
}
