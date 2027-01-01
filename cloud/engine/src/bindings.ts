import type { Installation } from "@repo/cloud-contract/installation";

/** What `pakshi host` gives the engine. */
export interface Bindings {
  readonly INSTALLATION: Installation;
  /** The Cloudflare account of the projects. */
  readonly ACCOUNT: string;
  /** It can change and delete every project. Nothing else on Pakshi Cloud has it. */
  readonly TOKEN: string;
  /** Optional Engine secrets, set separately by the account owner. */
  readonly BILLING_OPERATOR?: string;
  readonly BILLING_TOKEN?: string;
  /** The bucket with all builds. */
  readonly BUILDS: R2Bucket;
  /** What the edge reads. */
  readonly DIRECTORY: KVNamespace;
  readonly USAGE: DurableObjectNamespace<import("./usage.ts").InstallationUsage>;
  readonly INDEXES: AiSearchNamespace;
  /** The Runtime for the projects, from `scripts/write-runtime.ts`. */
  readonly ASSETS: Fetcher;
}

declare global {
  namespace Cloudflare {
    interface Env extends Bindings {}
  }
}
