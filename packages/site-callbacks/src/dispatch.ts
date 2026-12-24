import type { CallSite } from "./types.ts";

export interface SiteWorker {
  pakshi: CallSite;
}

export function dispatchSite<Worker>(
  sites: { get(...args: Parameters<DispatchNamespace["get"]>): Worker },
  name: string,
) {
  return sites.get(name, {}, { limits: { cpuMs: 100, subRequests: 50 } });
}
