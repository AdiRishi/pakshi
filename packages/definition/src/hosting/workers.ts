/** How Cloudflare runs both Workers, on a developer's computer and when they are deployed. */
export const workerCompatibility = {
  compatibilityDate: "2026-12-01",
  /**
   * With the second one, the site's code and a webhook can call another Worker of the same account at
   * its public address.
   */
  compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
};

/**
 * What Cloudflare keeps of a Worker for a week. Pakshi writes its own line for each request, because
 * Cloudflare's has the headers too. It still adds the path of the request to each of our lines. There
 * it hides what looks like a key, and no name. A trace says in which town the visitor is, so nobody
 * gets traces who didn't ask for them.
 */
export const observability = {
  enabled: true,
  redact_query_string: true,
  logs: { enabled: true, invocation_logs: false },
  traces: { enabled: false },
};

/** What belongs to the site's Worker `name` in its owner's account, as far as both Workers name it. */
export const namesBeside = (name: string) => ({
  runtime: `${name}-runtime`,
  /** Only a site that has workflows gets it. */
  workflows: `${name}-workflows`,
});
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
 * has an index of its own. For another model, change all three. The next deployment then makes the
 * new index beside the old one, and the search fills it again from the content.
 */
export const embedding = {
  model: "@cf/qwen/qwen3-embedding-0.6b",
  dimensions: 1024,
  /** How the name of its index ends. */
  index: "search-1",
} as const;
