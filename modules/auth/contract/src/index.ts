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

const oneVisitor = [
  Schema.Struct({ email: EmailAddress }),
  Schema.Struct({ id: Schema.NonEmptyString }),
] as const;
export const VisitorChoice = Schema.Union(oneVisitor) satisfies Schema.Codec<Auth.VisitorChoice>;
export const TwoStepChoice = Schema.Union([
  ...oneVisitor,
  Schema.Struct({ everyone: Schema.Literal(true) }),
]) satisfies Schema.Codec<Auth.TwoStepChoice>;
