// What one project may use. All projects share the account's limits, and the platform pays for them.

/** For one request. A site's code can be anything. */
export const siteLimits = { cpuMs: 5_000, subRequests: 500 };
/** A Runtime hashes passwords and makes images, and all its code is Pakshi's. */
export const runtimeLimits = { cpuMs: 30_000, subRequests: 2_000 };

export const workflowsAMinute = 300;
/** The account allows 50,000 at work. */
export const openWorkflows = 2_000;
