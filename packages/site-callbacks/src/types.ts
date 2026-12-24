import type { Json, SiteCall } from "@repo/protocol";

export type CallSite = (call: SiteCall) => Promise<Json>;
