/**
 * TEMPORARY. Settings of the built-in features that are not modules yet: auth and
 * commerce. When one moves to `defineModule`, delete it from here
 * and from the Runtime Worker's builtin.ts. Add nothing new.
 */
import { AuthConfig } from "@repo/auth-contract";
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
  AccessConfig,
  CommerceConfig,
  OrdersConfig,
  PaymentsConfig,
  SubscriptionsConfig,
]);

export const BuiltinConfig = Schema.Struct({
  auth: Schema.optionalKey(AuthConfig),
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

export function validateBuiltins(config: BuiltinConfig) {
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

/** A site release cannot change these yet. They need an updated Runtime Worker. */
export function installedSettings(config: BuiltinConfig) {
  const { auth, payments, commerce, access, subscriptions, orders } = config;
  return {
    auth,
    payments,
    commerce,
    access,
    subscriptions,
    orders,
  };
}
