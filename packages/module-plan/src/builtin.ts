/**
 * TEMPORARY. Settings of the built-in features that are not modules yet: auth, forms,
 * content, media and commerce. When one moves to `defineModule`, delete it from here
 * and from the Runtime Worker's builtin.ts. Add nothing new.
 */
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
import * as Schema from "effect/Schema";

type PaymentsConfig = typeof PaymentsConfig.Type;

export const BuiltinSettings = Schema.Union([
  AuthConfig,
  FormsConfig,
  ContentConfig,
  MediaConfig,
  AccessConfig,
  CommerceConfig,
  OrdersConfig,
  PaymentsConfig,
  SubscriptionsConfig,
]);

export const BuiltinConfig = Schema.Struct({
  auth: Schema.optionalKey(AuthConfig),
  forms: Schema.optionalKey(FormsConfig),
  content: Schema.optionalKey(ContentConfig),
  media: Schema.optionalKey(MediaConfig),
  payments: Schema.optionalKey(PaymentsConfig),
  commerce: Schema.optionalKey(CommerceConfig),
  access: Schema.optionalKey(AccessConfig),
  subscriptions: Schema.optionalKey(SubscriptionsConfig),
  orders: Schema.optionalKey(OrdersConfig),
});
export type BuiltinConfig = typeof BuiltinConfig.Type;
type BuiltinName = keyof BuiltinConfig;

export function builtinNames(config: BuiltinConfig) {
  const names: readonly BuiltinName[] = [
    "auth",
    "forms",
    "content",
    "media",
    "payments",
    "commerce",
    "access",
    "subscriptions",
    "orders",
  ];
  return names.filter((name) => config[name]);
}

const packages = {
  auth: "Auth with @pakshi/auth",
  access: "Access with @pakshi/access",
  subscriptions: "Subscriptions with @pakshi/subscriptions",
  orders: "Orders with @pakshi/orders",
} as const;
const needs = {
  access: { gives: "grants access", modules: ["auth", "access"] },
  pass: { gives: "sells a pass", modules: ["auth", "access", "subscriptions"] },
  order: { gives: "is something to collect", modules: ["orders"] },
} as const;
const list = new Intl.ListFormat("en");

function validateOffers(config: BuiltinConfig, { offers, tax }: PaymentsConfig) {
  for (const [offer, { fulfilment, taxClass }] of Object.entries(offers)) {
    const { gives, modules } = needs[fulfilment.kind];
    const missing = modules.filter((name) => !config[name]).map((name) => packages[name]);
    if (missing.length)
      throw new Error(`The offer "${offer}" ${gives}. Enable ${list.format(missing)}.`);
    if (!Object.hasOwn(tax.rates, taxClass))
      throw new Error(`The offer "${offer}" has no rate for the tax class "${taxClass}".`);
  }
}

function validateStore(config: BuiltinConfig) {
  const { auth, payments, commerce, access, subscriptions, orders } = config;
  if (payments) validateOffers(config, payments);
  else if (commerce || orders || access || subscriptions)
    throw new Error("Enable Checkout with @pakshi/payments to take payments.");
  if (commerce && !orders) throw new Error("Commerce requires Orders.");
  if (access && !auth) throw new Error("Personal access requires Auth.");
  if (subscriptions && !access) throw new Error("A subscription pass requires Access.");
  if (payments && !commerce && Object.keys(payments.offers).length === 0)
    throw new Error("Define at least one offer, or enable Commerce to sell products.");
}

export function validateBuiltins(config: BuiltinConfig) {
  validateStore(config);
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

export function hasFormFiles(config: BuiltinConfig) {
  return Object.values(config.forms?.definitions ?? {}).some(({ controls }) =>
    new Set<string>(controls).has("file"),
  );
}

/** Explains a published field that disappeared, unless the site has run this release before. */
export function contentRemoval(current: BuiltinConfig, next: BuiltinConfig) {
  if (!current.content || !next.content) return;
  for (const [name, { fields }] of Object.entries(current.content.collections)) {
    const path = "content." + name;
    const candidate = Object.hasOwn(next.content.collections, name)
      ? next.content.collections[name]
      : undefined;
    if (!candidate)
      return `${path} disappeared. Restore the collection or roll back to an installed release.`;
    const keys = new Set(
      Object.entries(candidate.fields).map(([field, value]) => storageKey(field, value)),
    );
    for (const [field, value] of Object.entries(fields)) {
      const key = storageKey(field, value);
      if (!keys.has(key))
        return `${path}.${field} disappeared. If you renamed it, set key: "${key}" on the new field. Otherwise restore the field or roll back to an installed release.`;
    }
  }
}

/** A site release cannot change these yet. They need an updated Runtime Worker. */
export function installedSettings(config: BuiltinConfig) {
  const { auth, forms, content, media, payments, commerce, access, subscriptions, orders } = config;
  return {
    auth,
    forms,
    media,
    payments,
    commerce,
    access,
    subscriptions,
    orders,
    content: content && { ...content, collections: undefined },
  };
}
