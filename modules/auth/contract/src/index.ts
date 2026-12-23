import * as Schema from "effect/Schema";

import type * as Auth from "./types.ts";

export type * from "./types.ts";
export type AuthConfig = Auth.AuthConfig;

export const AuthConfig = Schema.Struct({
  id: Schema.Literal("auth"),
}) satisfies Schema.Codec<AuthConfig>;
