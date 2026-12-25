declare namespace Cloudflare {
  interface Env {
    readonly DIRECTORY: KVNamespace;
    readonly USAGE: DurableObjectNamespace<import("../src/usage.ts").Usage>;
  }
  interface GlobalProps {
    readonly mainModule: typeof import("../src/worker.ts");
  }
}
