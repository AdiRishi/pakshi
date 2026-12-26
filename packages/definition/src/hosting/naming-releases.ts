/**
 * Names the release that asks, as the hash of its definition. Each request of a site to its Runtime
 * has it, and only a Runtime reads it that finds the releases of its site by itself.
 */
export const releaseHeaderName = "Pakshi-Release";

/** The Runtime doesn't know the release that asks. The site sends its definition and asks again. */
export const unknownRelease = 409;

/** Where the site sends its definition. Only its binding gets there. */
export const releasePath = "/release";
