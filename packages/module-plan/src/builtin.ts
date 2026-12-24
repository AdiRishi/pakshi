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

export const BuiltinSettings = Schema.Union([AuthConfig, CommerceConfig, OrdersConfig]);

export const BuiltinConfig = Schema.Struct({
  auth: Schema.optionalKey(AuthConfig),
  commerce: Schema.optionalKey(CommerceConfig),
  orders: Schema.optionalKey(OrdersConfig),
  /** Every module in the order of pakshi.config.ts, while some of them are outside `modules`. */
  order: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type BuiltinConfig = typeof BuiltinConfig.Type;
type BuiltinName = Exclude<keyof BuiltinConfig, "order">;

export function builtinNames(config: BuiltinConfig) {
  const names: readonly BuiltinName[] = ["auth", "commerce", "orders"];
  return names.filter((name) => config[name]);
}

export function validateBuiltins(config: BuiltinConfig, { sells }: { readonly sells: boolean }) {
  const { commerce, orders } = config;
  if (!sells && (commerce || orders))
    throw new Error("Enable Checkout with @pakshi/payments to take payments.");
  if (commerce && !orders) throw new Error("Commerce requires Orders.");
}

/** A site release cannot change these yet. They need an updated Runtime Worker. */
export function installedSettings(config: BuiltinConfig) {
  const { auth, commerce, orders } = config;
  return {
    auth,
    commerce,
    orders,
  };
}
