import * as Schema from "effect/Schema";

import type * as Auth from "./types.ts";

export type * from "./types.ts";
export type AuthConfig = Auth.AuthConfig;

const LanguageTag = Schema.String.check(Schema.isPattern(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/iu));

export const AuthConfig = Schema.Struct({
  id: Schema.Literal("auth"),
  codeEmails: Schema.optionalKey(
    Schema.Record(
      LanguageTag,
      Schema.Struct({
        subject: Schema.NonEmptyString,
        text: Schema.TemplateLiteral([Schema.String, "{code}", Schema.String]),
      }),
    ),
  ),
}) satisfies Schema.Codec<AuthConfig>;
