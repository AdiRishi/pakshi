/**
 * TEMPORARY. Settings of the built-in features that are not modules yet: auth and
 * commerce. When one moves to `defineModule`, delete it from here
 * and from the Runtime Worker's builtin.ts. Add nothing new.
 */
import { AuthConfig } from "@repo/auth-contract";
import * as Schema from "effect/Schema";

const OrdersConfig = Schema.Struct({
  id: Schema.Literal("orders"),
  path: Schema.String.check(Schema.isPattern(/^\/(?!\/)[^\\#?\s]*$/u), Schema.isMaxLength(1024)),
});
const CommerceConfig = Schema.Struct({ id: Schema.Literal("commerce") });
const AccessConfig = Schema.Struct({ id: Schema.Literal("access") });
const SubscriptionsConfig = Schema.Struct({ id: Schema.Literal("subscriptions") });

export const BuiltinSettings = Schema.Union([
  AuthConfig,
  AccessConfig,
  CommerceConfig,
  OrdersConfig,
  SubscriptionsConfig,
]);

export const BuiltinConfig = Schema.Struct({
  auth: Schema.optionalKey(AuthConfig),
  commerce: Schema.optionalKey(CommerceConfig),
  access: Schema.optionalKey(AccessConfig),
  subscriptions: Schema.optionalKey(SubscriptionsConfig),
  orders: Schema.optionalKey(OrdersConfig),
});
export type BuiltinConfig = typeof BuiltinConfig.Type;
type BuiltinName = keyof BuiltinConfig;

export function builtinNames(config: BuiltinConfig) {
  const names: readonly BuiltinName[] = ["auth", "commerce", "access", "subscriptions", "orders"];
  return names.filter((name) => config[name]);
}

export function validateBuiltins(config: BuiltinConfig, { sells }: { readonly sells: boolean }) {
  const { auth, commerce, access, subscriptions, orders } = config;
  if (!sells && (commerce || orders || access || subscriptions))
    throw new Error("Enable Checkout with @pakshi/payments to take payments.");
  if (commerce && !orders) throw new Error("Commerce requires Orders.");
  if (access && !auth) throw new Error("Personal access requires Auth.");
  if (subscriptions && !access) throw new Error("A subscription pass requires Access.");
}

/** A site release cannot change these yet. They need an updated Runtime Worker. */
export function installedSettings(config: BuiltinConfig) {
  const { auth, commerce, access, subscriptions, orders } = config;
  return {
    auth,
    commerce,
    access,
    subscriptions,
    orders,
  };
}
