import type { SiteConfig } from "@repo/sdk-client";

export type { Client, SiteConfig } from "@repo/sdk-client";

export function defineSite<const Config extends SiteConfig>(config: Config): Config {
  return config;
}
