/** How Cloudflare runs both Workers, on a developer's computer and when they are deployed. */
export const workerCompatibility = {
  compatibilityDate: "2026-12-31",
  /**
   * With the second one, the site's code and a webhook can call another Worker of the same account at
   * its public address.
   */
  compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
};

/**
 * Cloudflare's invocation logs include request headers. Pakshi writes its own summaries and samples
 * them after it knows the outcome, so every failure stays. Cloudflare still adds the path and hides
 * what looks like a key there. Traces include the visitor's town, so they stay off by default.
 */
export const observability = {
  enabled: true,
  redact_query_string: true,
  logs: { enabled: true, invocation_logs: false },
  traces: { enabled: false },
};

/** The same for Cloudflare's API and its Build Output, which have other names for it than Wrangler. */
export const workerObservability = {
  enabled: observability.enabled,
  redactQueryString: observability.redact_query_string,
  logs: { enabled: observability.logs.enabled, invocationLogs: observability.logs.invocation_logs },
  traces: observability.traces,
};

/** What Pakshi reads from VERSION, either Worker metadata or JSON set by Pakshi Cloud. */
export type VersionBinding = {
  readonly id: string;
  /** Only the live Runtime with a search index gets the identity of its project. */
  readonly search?: {
    readonly installation: string;
    readonly projectId: string;
    readonly previewId: null;
  };
};

/** What belongs to the site's Worker `name` in its owner's account, as far as both Workers name it. */
export const namesBeside = (name: string) => ({
  runtime: `${name}-runtime`,
  /** Only a site that has workflows gets it. */
  workflows: `${name}-workflows`,
});

/** Vite puts the site's hashed files here. Files copied from public/assets can keep stable names. */
export const hashedAssets = "assets/hashed";
/** On the Runtime origin, Vite names every file under this path by content. */
export const studioAssets = "/studio/assets/";

/** The class that Vite adds to the site's Worker for all of its workflows. */
export const workflowClass = "Workflows";

/** Carries the ID of a request from the site to the Runtime, and to the handlers of the site. */
export const requestHeaderName = "Pakshi-Request";

/**
 * How often a job is tried again before it is given up. With the Runtime's delays between them, a
 * provider gets almost six hours to recover.
 */
export const jobRetries = 10;

/**
 * What compares texts by their meaning. The vectors of two models can't be compared, so each model
 * has an index of its own. For another model, change both. The next deployment then makes the
 * new index beside the old one, and the search fills it again from the content.
 */
export const embedding = {
  model: "@cf/qwen/qwen3-embedding-0.6b",
  /** How the name of its index ends. */
  index: "search-1",
} as const;
