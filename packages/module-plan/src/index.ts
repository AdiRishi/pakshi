import { AuthConfig } from "@repo/auth-contract";
import { ContentConfig, hasMediaFields, validateConfig } from "@repo/content-contract";
import { storageKey } from "@repo/fields";
import { FormsConfig, initialQuestions, validateQuestions } from "@repo/forms-contract";
import { MediaConfig } from "@repo/media-contract";
import {
  AccessConfig,
  CommerceConfig,
  OrdersConfig,
  PaymentsConfig,
  SubscriptionsConfig,
} from "@repo/payments-contract";
import { DataConfig, validateRecords } from "@repo/records";
import { Callbacks } from "@repo/site-callbacks";
import * as Schema from "effect/Schema";

const Extension = Schema.Struct({
  id: Schema.Literal("extension"),
  name: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9.-]{0,95}$/u)),
  version: Schema.String.check(Schema.isPattern(/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/u)),
  options: Schema.JsonObject,
});
export type Extension = typeof Extension.Type;

export const SiteConfig = Schema.Struct({
  callbacks: Schema.optionalKey(Callbacks),
  modules: Schema.Record(
    Schema.NonEmptyString,
    Schema.Union([
      AuthConfig,
      FormsConfig,
      ContentConfig,
      MediaConfig,
      DataConfig,
      AccessConfig,
      CommerceConfig,
      OrdersConfig,
      PaymentsConfig,
      SubscriptionsConfig,
      Extension,
    ]),
  ).check(Schema.isMinProperties(1)),
});
export type SiteConfig = typeof SiteConfig.Type;

export const RuntimeConfig = Schema.Struct({
  auth: Schema.optionalKey(AuthConfig),
  data: Schema.optionalKey(DataConfig),
  forms: Schema.optionalKey(FormsConfig),
  content: Schema.optionalKey(ContentConfig),
  media: Schema.optionalKey(MediaConfig),
  payments: Schema.optionalKey(PaymentsConfig),
  commerce: Schema.optionalKey(CommerceConfig),
  access: Schema.optionalKey(AccessConfig),
  subscriptions: Schema.optionalKey(SubscriptionsConfig),
  orders: Schema.optionalKey(OrdersConfig),
  extensions: Schema.optionalKey(Schema.Array(Extension).check(Schema.isNonEmpty())),
  callbacks: Schema.optionalKey(Callbacks),
}).check(
  Schema.makeFilter(
    (config) =>
      Object.keys(config).some((key) => key !== "callbacks") || "Enable at least one module.",
  ),
);
export type RuntimeConfig = typeof RuntimeConfig.Type;

export function moduleNames(config: RuntimeConfig) {
  const names = Object.keys(config).filter((name) => name !== "extensions" && name !== "callbacks");
  for (const module of config.extensions ?? []) names.push(module.name);
  return names;
}

function validateStore({ auth, payments, commerce, access, subscriptions, orders }: RuntimeConfig) {
  if ((commerce || orders || access || subscriptions) && !payments)
    throw new Error("Enable Checkout with @pakshi/payments to take payments.");
  if (commerce && !orders) throw new Error("Commerce requires Orders.");
  if (access && !auth) throw new Error("Personal access requires Auth.");
  if (subscriptions && !access) throw new Error("A subscription pass requires Access.");
  if (!payments) return;
  if (!commerce && Object.keys(payments.offers).length === 0)
    throw new Error("Define at least one offer or enable Commerce for carts.");
  for (const [name, { fulfilment }] of Object.entries(payments.offers)) {
    if (fulfilment.kind === "access" && !access) throw new Error(`${name} requires Access.`);
    if (fulfilment.kind === "pass" && !subscriptions)
      throw new Error(`${name} requires Subscriptions.`);
    if (fulfilment.kind === "order" && !orders) throw new Error(`${name} requires Orders.`);
  }
}

export function validateModules(config: RuntimeConfig) {
  validateStore(config);
  const names = new Set(Object.keys(RuntimeConfig.fields));
  for (const { name } of config.extensions ?? []) {
    if (names.has(name)) throw new Error(`Duplicate or reserved module name: ${name}.`);
    names.add(name);
  }
  if (config.data && !config.auth) throw new Error("Private records require Auth.");
  if (config.data) validateRecords(config.data);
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

export function planModules({ modules, callbacks }: SiteConfig): RuntimeConfig {
  const byId = new Map<string, SiteConfig["modules"][string]>();
  const extensions: Extension[] = [];
  for (const module of Object.values(modules)) {
    if (module.id === "extension") {
      extensions.push(module);
      continue;
    }
    if (byId.has(module.id)) throw new Error(`Enable the ${module.id} module only once.`);
    byId.set(module.id, module);
  }
  extensions.sort((a, b) => (a.name < b.name ? -1 : a.name === b.name ? 0 : 1));
  const config = Schema.decodeSync(RuntimeConfig)({
    ...Object.fromEntries(byId),
    ...(extensions.length && { extensions }),
    ...(callbacks?.length && { callbacks }),
  });
  validateModules(config);
  return config;
}

export function hasFormFiles(config: RuntimeConfig) {
  return Object.values(config.forms?.definitions ?? {}).some(({ controls }) =>
    new Set<string>(controls).has("file"),
  );
}

export function hasScheduledWork(config: RuntimeConfig) {
  return Boolean(
    config.forms ||
    config.content ||
    config.media ||
    config.payments ||
    config.callbacks?.some((callback) => callback.kind !== "discount"),
  );
}

export const ReleaseSchema = Schema.Struct({
  content: Schema.optionalKey(ContentConfig.fields.collections),
  data: Schema.optionalKey(DataConfig.fields.collections),
  callbacks: Schema.optionalKey(Callbacks),
});
export type ReleaseSchema = typeof ReleaseSchema.Type;

type Fields = Readonly<Record<string, Parameters<typeof storageKey>[1]>>;

function missingField(before: Fields, after: Fields) {
  const keys = new Set(Object.entries(after).map(([name, field]) => storageKey(name, field)));
  for (const [name, field] of Object.entries(before)) {
    const key = storageKey(name, field);
    if (!keys.has(key)) return { name, key };
  }
}

export function collectionRemoval(current: RuntimeConfig, next: RuntimeConfig) {
  for (const area of ["data", "content"] as const) {
    const before = current[area]?.collections;
    const after = next[area]?.collections;
    if (!before || !after) continue;
    for (const [name, definition] of Object.entries(before)) {
      const path = area + "." + name;
      const candidate = after[name];
      if (!candidate || !Object.hasOwn(after, name))
        return `${path} disappeared. Restore the collection or roll back to an installed schema.`;
      const field =
        missingField(definition.fields, candidate.fields) ??
        ("managed" in definition &&
          missingField(definition.managed, "managed" in candidate ? candidate.managed : {}));
      if (field)
        return `${path}.${field.name} disappeared. If you renamed it, set key: "${field.key}" on the new field. Otherwise restore the field or roll back to an installed schema.`;
    }
  }
}

export function installationSettings(config: RuntimeConfig) {
  return {
    ...config,
    callbacks: undefined,
    ...(config.content && { content: { ...config.content, collections: undefined } }),
    ...(config.data && { data: { ...config.data, collections: undefined } }),
  };
}

export function withRelease(config: RuntimeConfig, schema: ReleaseSchema): RuntimeConfig {
  if (!!config.content !== !!schema.content || !!config.data !== !!schema.data)
    throw new Error("A collection change cannot add or remove a module.");
  const next = {
    ...config,
    ...(config.content &&
      schema.content && {
        content: { ...config.content, collections: schema.content },
      }),
    ...(config.data && schema.data && { data: { ...config.data, collections: schema.data } }),
  };
  if (schema.callbacks) next.callbacks = schema.callbacks;
  else delete next.callbacks;
  validateModules(next);
  return next;
}

export async function releaseRevision(config: RuntimeConfig) {
  const definition = JSON.stringify({
    content: config.content?.collections,
    data: config.data?.collections,
    callbacks: config.callbacks,
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(definition));
  return { id: new Uint8Array(digest).toHex(), definition };
}
