import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { planModules, type RuntimeConfig, SiteConfig } from "@repo/module-plan";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

const strict = { onExcessProperty: "error" } as const;
const Declared = Schema.Record(Schema.String, Schema.Unknown);
const isSite = Schema.is(
  Schema.Struct({
    modules: Schema.Record(Schema.String, Declared),
    callbacks: Schema.Array(
      Schema.Struct({ handler: Schema.String, schedule: Schema.optionalKey(Schema.Unknown) }),
    ),
    workflows: Schema.Array(Schema.String),
  }),
);
const readOptions = Schema.decodeUnknownSync(SiteConfig, strict);

export function siteVite(): Promise<typeof import("vite")> {
  const require = createRequire(resolve("package.json"));
  return import(pathToFileURL(require.resolve("vite")).href);
}

export async function loadSiteConfig(command: "serve" | "build" = "serve"): Promise<{
  config: SiteConfig;
  runtime: RuntimeConfig;
  /** Workflows the site declares. Each needs a file in src/workflows. */
  workflows: readonly string[];
  dependencies: string[];
}> {
  const vite = await siteVite();
  const loaded = await vite.loadConfigFromFile(
    { command, mode: command === "serve" ? "development" : "production" },
    resolve("pakshi.config.ts"),
  );
  if (!loaded) throw new Error("Run this command in a site containing pakshi.config.ts.");
  if (!isSite(loaded.config))
    throw new Error("Export the result of defineSite from pakshi.config.ts.");
  const { modules, callbacks, workflows } = loaded.config;
  const site = {
    handlers: callbacks.flatMap(({ handler, schedule }) => (schedule ? [] : [handler])),
    schedules: callbacks.flatMap(({ schedule }) => (schedule ? [schedule] : [])),
  };
  const config = readOptions({
    modules: Record.map(modules, (module) => Record.remove(module, "client")),
    ...(callbacks.length && { site }),
  });
  return {
    config,
    runtime: planModules(config),
    workflows,
    dependencies: loaded.dependencies.map((file) => resolve(file)),
  };
}
