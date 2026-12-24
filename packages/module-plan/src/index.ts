import { SiteOptions } from "@repo/site-callbacks";
import * as Schema from "effect/Schema";

import { BuiltinConfig, builtinNames, BuiltinSettings, validateBuiltins } from "./builtin.ts";

export { contentRemoval, hasFormFiles, installedSettings, type BuiltinConfig } from "./builtin.ts";

const Module = Schema.Struct({
  /** Permanent. The site chooses its own name for the SDK. */
  id: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u)),
  /** The package that implements the module in the Runtime. */
  runtime: Schema.NonEmptyString,
  options: Schema.JsonObject,
});
export type Module = typeof Module.Type;

/** What `pakshi.config.ts` declares, without its functions. */
export const SiteConfig = Schema.Struct({
  modules: Schema.Record(
    Schema.NonEmptyString,
    Schema.Union([Module, ...BuiltinSettings.members]),
  ).check(Schema.isMinProperties(1)),
  site: Schema.optionalKey(SiteOptions),
});
export type SiteConfig = typeof SiteConfig.Type;

/** Everything a release tells the Runtime. It is saved with the release and never edited. */
export const RuntimeConfig = Schema.Struct({
  ...BuiltinConfig.fields,
  modules: Schema.optionalKey(Schema.Array(Module)),
  site: Schema.optionalKey(SiteOptions),
});
export type RuntimeConfig = typeof RuntimeConfig.Type;

export function moduleNames(config: RuntimeConfig): string[] {
  return [...builtinNames(config), ...(config.modules ?? []).map(({ id }) => id)];
}

export function validateModules(config: RuntimeConfig) {
  if (!moduleNames(config).length) throw new Error("Enable at least one module.");
  validateBuiltins(config);
}

export function planModules({ modules, site }: SiteConfig): RuntimeConfig {
  const names = new Set<string>();
  const generic: Module[] = [];
  const builtin: [string, (typeof BuiltinSettings)["Type"]][] = [];
  for (const module of Object.values(modules)) {
    if (names.has(module.id)) throw new Error(`Add the ${module.id} module only once.`);
    names.add(module.id);
    if ("runtime" in module) generic.push(module);
    else builtin.push([module.id, module]);
  }
  generic.sort((a, b) => (a.id < b.id ? -1 : 1));
  const config = Schema.decodeUnknownSync(RuntimeConfig)({
    ...Object.fromEntries(builtin),
    ...(generic.length && { modules: generic }),
    ...(site && { site }),
  });
  validateModules(config);
  return config;
}

function canonical(value: Schema.Json): Schema.Json {
  if (Array.isArray(value)) return value.map(canonical);
  if (!(value instanceof Object)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => [key, canonical(item)]),
  );
}

const encode = Schema.encodeSync(Schema.toCodecJson(RuntimeConfig));

/** Identifies a release by its contents. Cloudflare can reorder the keys of a JSON binding. */
export async function releaseId(config: RuntimeConfig) {
  const definition = JSON.stringify(canonical(encode(config)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(definition));
  return { id: new Uint8Array(digest).toHex(), definition };
}
