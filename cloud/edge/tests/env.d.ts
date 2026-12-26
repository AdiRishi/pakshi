declare namespace Cloudflare {
  interface Env {
    readonly INSTALLATION: string;
    readonly DIRECTORY: KVNamespace;
    readonly USAGE: DurableObjectNamespace<import("../src/usage.ts").Usage>;
    /** One project with the real Runtime, see `runtimes.js`. */
    readonly RUNTIMES: DispatchNamespace;
    /** The bucket of that project, where a deployer leaves the file of its key. */
    readonly FILES: R2Bucket;
    readonly BUILDS: R2Bucket;
    readonly EMAILS_A_DAY: number;
  }
  interface GlobalProps {
    readonly mainModule: typeof import("../src/worker.ts");
  }
}
