import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { planModules, type RuntimeConfig, SiteConfig } from "@repo/module-plan";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

const strict = { onExcessProperty: "error" } as const;
const readSite = Schema.decodeUnknownSync(
  Schema.Struct({
    modules: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Unknown)),
    callbacks: Schema.optionalKey(Schema.Array(Schema.Record(Schema.String, Schema.Unknown))),
  }),
  strict,
);
const readOptions = Schema.decodeUnknownSync(SiteConfig, strict);

export function siteVite(): Promise<typeof import("vite")> {
  const require = createRequire(resolve("package.json"));
  return import(pathToFileURL(require.resolve("vite")).href);
}

export async function loadSiteConfig(command: "serve" | "build" = "serve"): Promise<{
  config: SiteConfig;
  runtime: RuntimeConfig;
  dependencies: string[];
}> {
  const vite = await siteVite();
  const loaded = await vite.loadConfigFromFile(
    { command, mode: command === "serve" ? "development" : "production" },
    resolve("pakshi.config.ts"),
  );
  if (!loaded) throw new Error("Run this command in a site containing pakshi.config.ts.");
  const site = readSite(loaded.config);
  const modules = Record.map(site.modules, (module) =>
    Predicate.isFunction(module.client) ? Record.remove(module, "client") : module,
  );
  const callbacks = site.callbacks?.map(({ run, ...declaration }) => {
    if (!Predicate.isFunction(run)) throw new Error("Each site callback needs a run function.");
    return declaration;
  });
  const config = readOptions({ modules, ...(callbacks && { callbacks }) });
  return {
    config,
    runtime: planModules(config),
    dependencies: loaded.dependencies.map((file) => resolve(file)),
  };
}
