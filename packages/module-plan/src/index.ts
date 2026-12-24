import { SiteOptions, TimeZone } from "@repo/site-callbacks";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

import { BuiltinConfig, builtinNames, BuiltinSettings, validateBuiltins } from "./builtin.ts";

export { installedSettings, type BuiltinConfig } from "./builtin.ts";

const Module = Schema.Struct({
  /** Permanent. The site chooses its own name for the SDK. */
  id: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u)),
  /** The package that implements the module in the Runtime. */
  runtime: Schema.NonEmptyString,
  options: Schema.JsonObject,
});
export type Module = typeof Module.Type;

type Settings = Module | (typeof BuiltinSettings)["Type"];

/** What `pakshi.config.ts` declares, without its functions. */
export interface SiteConfig {
  readonly modules: Readonly<Record<string, Settings>>;
  readonly timeZone?: string;
  readonly site?: SiteOptions;
}

interface Declared {
  readonly modules: Readonly<Record<string, object>>;
  readonly timeZone?: string;
  readonly site?: object;
}

/** Reads each module by the shape it claims, so an error names only the values that are wrong. */
export function readSite(declared: Declared): SiteConfig {
  if (Object.hasOwn(declared.modules, ""))
    throw new Error('Give each module a name in pakshi.config.ts, such as "checkout".');
  const modules = Record.map(declared.modules, (module) =>
    "runtime" in module ? Module : BuiltinSettings,
  );
  const Site = Schema.Struct({
    modules: Schema.Struct(modules),
    timeZone: Schema.optionalKey(TimeZone),
    site: Schema.optionalKey(SiteOptions),
  });
  return Schema.decodeUnknownSync(Site, { errors: "all", onExcessProperty: "error" })(declared);
}

/**
 * Everything a release tells the Runtime. It is saved with the release and never edited.
 * Studio's navigation follows the order of `modules`.
 */
export const RuntimeConfig = Schema.Struct({
  ...BuiltinConfig.fields,
  modules: Schema.optionalKey(Schema.Array(Module)),
  /** Where the business is. Studio shows every time in this zone. */
  timeZone: Schema.optionalKey(TimeZone),
  site: Schema.optionalKey(SiteOptions),
});
export type RuntimeConfig = typeof RuntimeConfig.Type;

export function moduleNames(config: RuntimeConfig): string[] {
  return [...builtinNames(config), ...(config.modules ?? []).map(({ id }) => id)];
}

export function validateModules(config: RuntimeConfig) {
  if (!moduleNames(config).length) throw new Error("Enable at least one module.");
  validateBuiltins(config, {
    sells: config.modules?.some(({ id }) => id === "payments") ?? false,
  });
}

export function planModules({ modules, timeZone, site }: SiteConfig): RuntimeConfig {
  const names = new Set<string>();
  const generic: Module[] = [];
  const builtin: [string, Settings][] = [];
  for (const module of Object.values(modules)) {
    if (names.has(module.id)) throw new Error(`Add the ${module.id} module only once.`);
    names.add(module.id);
    if ("runtime" in module) generic.push(module);
    else builtin.push([module.id, module]);
  }
  const config = Schema.decodeUnknownSync(RuntimeConfig)({
    ...Object.fromEntries(builtin),
    ...(builtin.length && names.size > 1 && { order: [...names] }),
    ...(generic.length && { modules: generic }),
    ...(timeZone !== undefined && { timeZone }),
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
