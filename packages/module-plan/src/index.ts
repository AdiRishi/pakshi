import { AuthConfig } from "@repo/auth-contract";
import { ContentConfig, hasMediaFields, validateConfig } from "@repo/content-contract";
import { FormsConfig, initialQuestions, validateQuestions } from "@repo/forms-contract";
import { MediaConfig } from "@repo/media-contract";
import { DataConfig } from "@repo/records";
import * as Schema from "effect/Schema";

export const SiteConfig = Schema.Struct({
  modules: Schema.Record(
    Schema.NonEmptyString,
    Schema.Union([AuthConfig, FormsConfig, ContentConfig, MediaConfig, DataConfig]),
  ).check(Schema.isMinProperties(1)),
});
export type SiteConfig = typeof SiteConfig.Type;

export const RuntimeConfig = Schema.Struct({
  auth: Schema.optionalKey(AuthConfig),
  data: Schema.optionalKey(DataConfig),
  forms: Schema.optionalKey(FormsConfig),
  content: Schema.optionalKey(ContentConfig),
  media: Schema.optionalKey(MediaConfig),
}).check(Schema.isMinProperties(1));
export type RuntimeConfig = typeof RuntimeConfig.Type;

export function validateModules(config: RuntimeConfig) {
  if (config.data && !config.auth) throw new Error("Private records require Auth.");
  for (const [name, definition] of Object.entries(config.data?.collections ?? {})) {
    for (const key of Object.keys(definition.fields)) {
      if (Object.hasOwn(definition.managed, key))
        throw new Error(`${name}.${key} cannot be both visitor and staff managed.`);
    }
  }
  if (config.content) {
    validateConfig(config.content);
    if (!config.media) {
      for (const [name, collection] of Object.entries(config.content.collections)) {
        if (hasMediaFields(collection.fields))
          throw new Error(`Enable Media in pakshi.config.ts to use media fields in ${name}.`);
      }
    }
  }
  for (const [name, definition] of Object.entries(config.forms?.definitions ?? {})) {
    if (!name.trim() || name === "." || name === "..") throw new Error("Provide a valid form ID.");
    const errors = validateQuestions(definition, initialQuestions(definition));
    for (const [id, reason] of errors) throw new Error(`${name}.${id} ${reason}`);
  }
}

export function planModules({ modules }: SiteConfig): RuntimeConfig {
  const byId = new Map<string, SiteConfig["modules"][string]>();
  for (const module of Object.values(modules)) {
    if (byId.has(module.id)) throw new Error(`Enable the ${module.id} module only once.`);
    byId.set(module.id, module);
  }
  const config = Schema.decodeSync(RuntimeConfig)(Object.fromEntries(byId));
  validateModules(config);
  return config;
}

export function hasFormFiles(config: RuntimeConfig) {
  return Object.values(config.forms?.definitions ?? {}).some(({ controls }) =>
    new Set<string>(controls).has("file"),
  );
}

export function hasScheduledWork(config: RuntimeConfig) {
  return Boolean(config.forms || config.content || config.media);
}
