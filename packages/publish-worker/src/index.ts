import { settingPrefix } from "@repo/protocol";
import type { ReleaseBuild } from "@repo/release-format";

export { releaseAssets } from "./assets.ts";
export { cloudflare, type CloudflareAuth, CloudflareError, getSubdomain, json } from "./api.ts";

interface Providers {
  readonly mode: "production" | "simulated";
  /** The operator's settings for modules, by their full names. */
  readonly settings: Readonly<Record<string, string>>;
}

interface Configured extends Providers {
  readonly config: ReleaseBuild["config"];
}

/** The operator's settings for these modules. A simulated environment uses no real provider. */
export function moduleSettings({ mode, config, settings }: Configured) {
  const prefixes = (config.modules ?? []).map(({ id }) => settingPrefix(id));
  return Object.fromEntries(
    Object.entries(mode === "simulated" ? {} : settings)
      .filter(([name]) => prefixes.some((prefix) => name.startsWith(prefix)))
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/** The key of each count names its environment, so every Runtime can share a namespace. */
export const rateLimit = {
  namespaceId: "7725744",
  simple: { limit: 20, period: 60 },
} as const;
