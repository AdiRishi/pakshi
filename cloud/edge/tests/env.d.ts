declare namespace Cloudflare {
  interface Env {
    readonly TRAFFIC: import("@repo/cloud-contract/traffic").TrafficProfile;
    readonly LIVE_BURST: RateLimit;
    readonly PREVIEW_BURST: RateLimit;
    readonly BURST_REPORTS: RateLimit;
    readonly INSTALLATION: string;
    readonly DIRECTORY: KVNamespace;
    readonly USAGE: DurableObjectNamespace<import("../src/usage.ts").Usage>;
    /** One project with the real Runtime, see `runtimes.js`. */
    readonly RUNTIMES: DispatchNamespace & { cancelAlarm(name: string): Promise<void> };
    readonly WORKFLOWS: Workflow<import("../src/workflows.ts").ProjectRun>;
    readonly WORKFLOW_USAGE: import("@repo/cloud-contract/limits").WorkflowService;
    readonly BACKUPS: Workflow<{ project: string }>;
    /** The bucket of that project, where a deployer leaves the file of its key. */
    readonly FILES: R2Bucket;
    readonly BUILDS: R2Bucket;
  }
  interface GlobalProps {
    readonly mainModule: typeof import("../src/worker.ts");
  }
}
