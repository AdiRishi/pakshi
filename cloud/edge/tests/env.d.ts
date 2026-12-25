declare namespace Cloudflare {
  interface Env {
    readonly DIRECTORY: KVNamespace;
    readonly USAGE: DurableObjectNamespace<import("../src/usage.ts").Usage>;
    /** One project with the real Runtime, see `runtimes.js`. */
    readonly RUNTIMES: DispatchNamespace;
    /** The database of that project. */
    readonly DB: D1Database;
  }
  interface GlobalProps {
    readonly mainModule: typeof import("../src/worker.ts");
  }
}
