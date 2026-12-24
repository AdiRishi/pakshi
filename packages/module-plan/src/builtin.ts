/**
 * TEMPORARY. Settings of auth, which is not a module yet. The port of Auth deletes this file and
 * the Runtime Worker's builtin.ts.
 */
import { AuthConfig } from "@repo/auth-contract";
import * as Schema from "effect/Schema";

export const BuiltinConfig = Schema.Struct({
  auth: Schema.optionalKey(AuthConfig),
  /** Every module in the order of pakshi.config.ts, while some of them are outside `modules`. */
  order: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type BuiltinConfig = typeof BuiltinConfig.Type;

export const builtinNames = ({ auth }: BuiltinConfig) => (auth ? ["auth"] : []);

/** A site release cannot change these yet. They need an updated Runtime Worker. */
export const installedSettings = ({ auth }: BuiltinConfig) => ({ auth });
