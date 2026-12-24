import { SiteOptions, TimeZone } from "@repo/site-callbacks";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

const Module = Schema.Struct({
  /** Permanent. The site chooses its own name for the SDK. */
  id: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u)),
  /** The package that implements the module in the Runtime. */
  runtime: Schema.NonEmptyString,
  options: Schema.JsonObject,
});
export type Module = typeof Module.Type;

/** What `pakshi.config.ts` declares, without its functions. */
export interface SiteConfig {
  readonly modules: Readonly<Record<string, Module>>;
  readonly timeZone?: string;
  readonly site?: SiteOptions;
}

interface Declared {
  readonly modules: Readonly<Record<string, object>>;
  readonly timeZone?: string;
  readonly site?: object;
}

export function readSite(declared: Declared): SiteConfig {
  if (Object.hasOwn(declared.modules, ""))
    throw new Error('Give each module a name in pakshi.config.ts, such as "checkout".');
  const Site = Schema.Struct({
    modules: Schema.Struct(Record.map(declared.modules, () => Module)),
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
  modules: Schema.optionalKey(Schema.Array(Module)),
  /** Where the business is. Studio shows every time in this zone. */
  timeZone: Schema.optionalKey(TimeZone),
  site: Schema.optionalKey(SiteOptions),
});
export type RuntimeConfig = typeof RuntimeConfig.Type;

export function moduleNames({ modules = [] }: RuntimeConfig) {
  return modules.map(({ id }) => id);
}

export function validateModules(config: RuntimeConfig) {
  if (!moduleNames(config).length) throw new Error("Enable at least one module.");
}

export function planModules({ modules, timeZone, site }: SiteConfig): RuntimeConfig {
  const chosen = Object.values(modules);
  const names = new Set<string>();
  for (const { id } of chosen) {
    if (names.has(id)) throw new Error(`Add the ${id} module only once.`);
    names.add(id);
  }
  const config: RuntimeConfig = {
    modules: chosen,
    ...(timeZone !== undefined && { timeZone }),
    ...(site && { site }),
  };
  validateModules(config);
  return config;
}

/** The same value with its keys in alphabetical order, for a checksum that ignores their order. */
export function canonical(value: Schema.Json): Schema.Json {
  if (Array.isArray(value)) return value.map(canonical);
  if (!(value instanceof Object)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => [key, canonical(item)]),
  );
}

const encode = Schema.encodeSync(Schema.toCodecJson(RuntimeConfig));

/**
 * Identifies a release by its contents, whatever the order of its keys. The definition keeps
 * their order, because Studio shows fields and questions in it.
 */
export async function releaseId(config: RuntimeConfig) {
  const encoded = encode(config);
  const contents = new TextEncoder().encode(JSON.stringify(canonical(encoded)));
  const digest = await crypto.subtle.digest("SHA-256", contents);
  return { id: new Uint8Array(digest).toHex(), definition: JSON.stringify(encoded) };
}
