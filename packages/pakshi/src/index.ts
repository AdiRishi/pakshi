import type { SiteConfig } from "@repo/sdk-client";

export type { Client, SiteConfig } from "@repo/sdk-client";
export { defineSiteModule, type Invoke, type SiteExtension } from "@repo/sdk-client";
export { data } from "./data.js";

export function defineSite<const Config extends SiteConfig>(config: Config): Config {
  return config;
}
