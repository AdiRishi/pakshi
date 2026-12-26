/**
 * Names the release that asks, as the hash of its definition. Each request of a site to its Runtime
 * has it, and only a Runtime reads it that finds the releases of its site by itself.
 */
export const releaseHeaderName = "Pakshi-Release";

/**
 * The Runtime's answer if it doesn't know the release that asks. The site sends its definition and
 * asks again. It has a header of its own, because a page can have any status.
 */
export const answerUnknownRelease = () =>
  new Response(null, { status: 409, headers: { [releaseHeaderName]: "unknown" } });
export const isUnknownRelease = ({ headers }: Response) =>
  headers.get(releaseHeaderName) === "unknown";

/** Where the site sends its definition. Only its binding gets there. */
export const releasePath = "/release";
