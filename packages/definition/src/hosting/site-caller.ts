/**
 * What the Runtime's binding to the site says, and what the site believes. Cloudflare only lets
 * whoever deploys a Worker write the `props` of its bindings, and a request from outside has none. In
 * an owner's account that is the owner. On Pakshi Cloud it is the platform, which never takes a
 * binding from a build.
 */
export const fromPakshi = { from: "pakshi" } as const;

/** The site's Worker asks its Runtime which Studio may frame its pages. */
export const studioOriginPath = "/studio-origin";

/** The `props` with which somebody reaches the site's Worker. */
export type SiteCaller = Partial<typeof fromPakshi>;

/**
 * On a developer's computer, the Runtime asks a server that loses the `props`. It sends a text in this
 * header, and the site asks its Runtime at `isTruePath` whether the text is its own. A Runtime online
 * has nothing there.
 */
export const localProofHeader = "Pakshi-Local";
export const isTruePath = "/pakshi/local";
