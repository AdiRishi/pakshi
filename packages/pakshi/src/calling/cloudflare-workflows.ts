import type { CallMessage, Json } from "@repo/definition/wire";

/** Where a run begins again. Cloudflare keeps the answers of the steps before it. */
export interface StepPlace {
  readonly name: string;
  /** 1 for the first step with this name. */
  readonly count: number;
}

/** What Cloudflare keeps for a run. */
export interface RunParameters {
  /** As the definition lists it. */
  readonly workflow: string;
  readonly inputVersion: string;
  readonly input: Json;
  /** The site's address when the run was started, for `site.url`. */
  readonly origin: string;
  /** Whose button started it, because they answer for all that the run does. */
  readonly pressedBy: CallMessage["pressedBy"];
}

interface NewRun {
  readonly id: string;
  readonly params: RunParameters;
}

/** The binding to Cloudflare Workflows, as far as Pakshi uses it. One holds all workflows of a site. */
export interface WorkflowsBinding {
  /** Unlike `create`, it doesn't throw for an ID that it knows. */
  createBatch(options: { readonly instances: readonly NewRun[] }): Promise<{
    readonly errors: readonly { readonly code: number; readonly message: string }[];
  }>;
  get(id: string): Promise<{
    status(): Promise<{ readonly status: string; readonly restarted?: boolean }>;
    restart(options: { readonly from?: StepPlace }): Promise<void>;
  }>;
}

export interface RunEvent {
  readonly instanceId: string;
  readonly payload: RunParameters;
}

export interface StepSettings {
  readonly retries: {
    readonly limit: number;
    readonly delay: number | "20 seconds";
    readonly backoff: "exponential";
  };
}

/** Cloudflare's `WorkflowStep`, as far as Pakshi uses it. */
export interface CloudflareStep {
  do<T>(name: string, settings: StepSettings, run: () => Promise<T>): Promise<T>;
  sleep(name: string, duration: string | number): Promise<void>;
  sleepUntil(name: string, time: Date): Promise<void>;
}
