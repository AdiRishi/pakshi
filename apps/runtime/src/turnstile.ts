import { siteverify, type SiteStorage, type Verifier } from "@repo/module/runtime";
import { recordRequest } from "@repo/module/usage";

import { type Bound, modeOf } from "./bindings.ts";

export function verifier(bound: Bound, sql: SiteStorage["sql"]): Verifier {
  if (bound.PAKSHI_TURNSTILE) return bound.PAKSHI_TURNSTILE;
  const { PAKSHI_WIDGET: key, PAKSHI_WIDGET_SECRET: secret, PAKSHI_WIDGET_HOSTS: hosts } = bound;
  const active = new Set(hosts?.split(",") ?? [new URL(bound.SITE_ADDRESS).hostname]);
  const simulated = LOCAL_BUILD && modeOf(bound) === "local" && !key;
  return {
    async sitekey(hostname) {
      if (simulated) return "local";
      return active.has(hostname) && key && secret ? key : null;
    },
    async verify(challenge) {
      if (simulated)
        return challenge.token === "local-" + challenge.action ? "verified" : "rejected";
      if (!active.has(challenge.hostname)) return "rejected";
      return key && secret ? siteverify(secret, challenge) : "unavailable";
    },
    async record(operation, outcome, at) {
      recordRequest(`turnstile.${operation}.${outcome}`, sql, at);
    },
  };
}
