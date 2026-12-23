import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { SiteConfig } from "@repo/forms-contract";
import * as Schema from "effect/Schema";

export function siteVite(): Promise<typeof import("vite")> {
  const require = createRequire(resolve("package.json"));
  return import(pathToFileURL(require.resolve("vite")).href);
}

export async function loadSiteConfig(command: "serve" | "build" = "serve") {
  const vite = await siteVite();
  const loaded = await vite.loadConfigFromFile(
    { command, mode: command === "serve" ? "development" : "production" },
    resolve("pakshi.config.ts"),
  );
  if (!loaded) throw new Error("Run this command in a site containing pakshi.config.ts.");
  const config = Schema.decodeUnknownSync(SiteConfig)(loaded.config);
  const [forms] = Object.values(config.modules);
  if (!forms) throw new Error("Enable Forms in pakshi.config.ts.");
  return {
    config,
    forms,
    dependencies: loaded.dependencies.map((file) => resolve(file)),
  };
}
