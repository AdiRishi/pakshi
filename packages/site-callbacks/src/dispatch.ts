import type { CallSite } from "./types.ts";

export interface SiteWorker {
  pakshi: CallSite;
}

export interface SiteNamespace<Worker = SiteWorker> {
  get(...args: Parameters<DispatchNamespace["get"]>): Worker;
}

/** What one request, job or workflow step may use of the site's own code. */
export const siteLimits = { cpuMs: 100, subRequests: 50 };

export function dispatchSite<Worker>(sites: SiteNamespace<Worker>, name: string) {
  return sites.get(name, {}, { limits: siteLimits });
}

/** Lets a Runtime call the code of the Site Worker it was released with. */
export function siteCaller(sites: SiteNamespace, name: string): CallSite {
  return (call) => dispatchSite(sites, name).pakshi(call);
}
