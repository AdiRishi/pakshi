import { EmailAddress, EmailSubject } from "@repo/email-contract";
import * as Schema from "effect/Schema";

import type * as Auth from "./types.ts";

const LanguageTag = Schema.String.check(Schema.isPattern(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/iu));

export const AuthOptions = Schema.Struct({
  codeEmails: Schema.optionalKey(
    Schema.Record(
      LanguageTag,
      Schema.Struct({
        subject: EmailSubject,
        text: Schema.TemplateLiteral([Schema.String, "{code}", Schema.String]),
      }),
    ),
  ),
}) satisfies Schema.Codec<Auth.AuthOptions>;

export const SiteUser = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  name: Schema.String,
}) satisfies Schema.Codec<Auth.SiteUser>;

export const TwoStepChoice = Schema.Union([
  Schema.Struct({ email: EmailAddress }),
  Schema.Struct({ everyone: Schema.Literal(true) }),
]) satisfies Schema.Codec<Auth.TwoStepChoice>;

export const VisitorChoice = Schema.Union([
  Schema.Struct({ email: EmailAddress }),
  Schema.Struct({ id: Schema.NonEmptyString }),
]) satisfies Schema.Codec<Auth.VisitorChoice>;

export const VisitorChange = Schema.Struct({
  id: Schema.Int,
  at: Schema.String,
  staff: Schema.NullOr(Schema.Struct({ id: Schema.String, email: Schema.NullOr(Schema.String) })),
  action: Schema.Literals(["two-step-off", "deleted"]),
  visitor: Schema.NullOr(Schema.String),
}) satisfies Schema.Codec<Auth.VisitorChange>;
