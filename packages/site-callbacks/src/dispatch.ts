import type { CallSite } from "./types.ts";

export interface SiteWorker {
  pakshi: CallSite;
}

export interface SiteNamespace<Worker = SiteWorker> {
  get(...args: Parameters<DispatchNamespace["get"]>): Worker;
}

/** What a site's own code may use in one request, job or workflow step. */
export const siteLimits = { cpuMs: 10_000, subRequests: 10_000 };

export function dispatchSite<Worker>(sites: SiteNamespace<Worker>, name: string) {
  return sites.get(name, {}, { limits: siteLimits });
}

/** Lets a Runtime call the code of the Site Worker it was released with. */
export function siteCaller(sites: SiteNamespace, name: string): CallSite {
  return (call) => dispatchSite(sites, name).pakshi(call);
}
