declare namespace Cloudflare {
  interface Env {
    readonly DIRECTORY: KVNamespace;
    readonly EMAIL_COUNTS: DurableObjectNamespace<import("../src/email.ts").EmailCount>;
  }
  interface GlobalProps {
    readonly mainModule: typeof import("../src/worker.ts");
  }
}
