/**
 * TEMPORARY. Settings of the built-in features that are not modules yet: auth and
 * commerce. When one moves to `defineModule`, delete it from here
 * and from the Runtime Worker's builtin.ts. Add nothing new.
 */
import { AuthConfig } from "@repo/auth-contract";
import * as Schema from "effect/Schema";

const CommerceConfig = Schema.Struct({ id: Schema.Literal("commerce") });

export const BuiltinSettings = Schema.Union([AuthConfig, CommerceConfig]);

export const BuiltinConfig = Schema.Struct({
  auth: Schema.optionalKey(AuthConfig),
  commerce: Schema.optionalKey(CommerceConfig),
  /** Every module in the order of pakshi.config.ts, while some of them are outside `modules`. */
  order: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type BuiltinConfig = typeof BuiltinConfig.Type;
type BuiltinName = Exclude<keyof BuiltinConfig, "order">;

export function builtinNames(config: BuiltinConfig) {
  const names: readonly BuiltinName[] = ["auth", "commerce"];
  return names.filter((name) => config[name]);
}

export function validateBuiltins(config: BuiltinConfig, { sells }: { readonly sells: boolean }) {
  if (!sells && config.commerce)
    throw new Error("Enable Checkout with @pakshi/payments to take payments.");
}

/** A site release cannot change these yet. They need an updated Runtime Worker. */
export function installedSettings(config: BuiltinConfig) {
  const { auth, commerce } = config;
  return {
    auth,
    commerce,
  };
}
