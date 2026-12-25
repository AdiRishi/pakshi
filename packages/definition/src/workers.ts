/** How Cloudflare runs both Workers, on a developer's computer and when they are deployed. */
export const workerCompatibility = {
  compatibilityDate: "2026-12-01",
  compatibilityFlags: ["nodejs_compat"],
};

/**
 * How often the queue brings a job again before it goes to the queue of jobs that were given up.
 * With the Runtime's delays between them, a provider gets almost six hours to recover.
 */
export const jobRetries = 10;

/** How the name of that queue ends. The Runtime tells the two queues apart by it. */
export const deadQueueEnding = "-dead";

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
