import type { TrafficBinding } from "./installation.ts";

export const trafficProfiles = ["observe", "pilot"] as const;
export type TrafficProfile = (typeof trafficProfiles)[number];
export type TrafficMode = TrafficProfile | "paused";

export const siteLimits = {
  observe: { cpuMs: 5_000, subRequests: 500 },
  pilot: { cpuMs: 100, subRequests: 50 },
};
export const runtimeLimits = { cpuMs: 30_000, subRequests: 2_000 };
export const burstSeconds = 60;
export const burstLimits = { LIVE_BURST: 600, PREVIEW_BURST: 120, BURST_REPORTS: 1 } as const;

/** Namespace IDs are positive integers. The key also includes the installation name. */
export function burstBindings(directory: string) {
  const start = 1 + Number.parseInt(directory.slice(0, 7), 16) * 4;
  return Object.entries(burstLimits).map(([name, limit], index) => ({
    name,
    namespaceId: String(start + index),
    simple: { limit, period: burstSeconds } as const,
  }));
}

export function installedTraffic(
  bindings: ReadonlyMap<string, typeof TrafficBinding.Type>,
  directory: string,
) {
  const profile = bindings.get("TRAFFIC");
  if (profile?.type !== "plain_text" || (profile.text !== "observe" && profile.text !== "pilot"))
    return null;
  for (const { name, namespaceId, simple } of burstBindings(directory)) {
    const bound = bindings.get(name);
    if (
      bound?.type !== "ratelimit" ||
      bound.namespaceId !== namespaceId ||
      bound.simple?.limit !== simple.limit ||
      bound.simple.period !== simple.period
    )
      return null;
  }
  return profile.text;
}

export const trafficChoices = [...trafficProfiles, "paused", "inherit"] as const;
export const trafficClasses = [
  "visitor",
  "checkout",
  "callback",
  "webhook",
  "recovery",
  "turnstile",
  "studio",
  "staff",
  "signIn",
  "backup",
  "operator",
] as const;
export type TrafficClass = (typeof trafficClasses)[number];
export const trafficKey = (name: string) => `traffic/${name}/policy`;
export const burstKey = (name: string, preview: boolean) =>
  `traffic/${name}/${preview ? "previews" : "live"}`;
export const trafficCacheSeconds = 30;

export interface TrafficRule {
  readonly choice: (typeof trafficChoices)[number];
  readonly expires: number | null;
}

export function trafficRuleAt(rule: TrafficRule | null, now: number): TrafficRule {
  return rule && (rule.expires === null || rule.expires > now)
    ? { choice: rule.choice, expires: rule.expires }
    : { choice: "inherit", expires: null };
}

export function effectiveTraffic(profile: TrafficProfile, rule: TrafficRule | null, now: number) {
  const { choice } = trafficRuleAt(rule, now);
  return choice === "inherit" ? profile : choice;
}
