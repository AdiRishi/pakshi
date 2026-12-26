/**
 * What the Runtime's binding to the site says, and what the site believes. Cloudflare only lets
 * whoever deploys a Worker write the `props` of its bindings, and a request from outside has none. In
 * an owner's account that is the owner. On Pakshi Cloud it is the platform, which never takes a
 * binding from a build.
 */
export const fromPakshi = { from: "pakshi" } as const;

/** The `props` with which somebody reaches the site's Worker. */
export type SiteCaller = Partial<typeof fromPakshi>;
