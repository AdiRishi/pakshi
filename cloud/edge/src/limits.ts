// What one project may use. All projects share the account's limits, and the platform pays for them.

/** For one request. A site's code can be anything. */
export const siteLimits = { cpuMs: 5_000, subRequests: 500 };
/** A Runtime hashes passwords and makes images, and all its code is Pakshi's. */
export const runtimeLimits = { cpuMs: 30_000, subRequests: 2_000 };

/** Longer work belongs into a workflow. A job that takes longer comes again. */
export const jobSeconds = 30;
/** Cloudflare runs 250 consumers of a queue at once, and one slow job can hold one of them. */
export const jobsAtOnce = 50;
/** The Runtime sends up to 100 at once, so this also lets single ones through beside them. */
export const jobsAMinute = 300;

export const workflowsAMinute = 300;
/** The account allows 50,000 at work. */
export const openWorkflows = 2_000;
