declare namespace Cloudflare {
  interface GlobalProps {
    readonly mainModule: typeof import("../src/worker.ts");
  }
}
