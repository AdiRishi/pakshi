import * as Schema from "effect/Schema";

import type * as Email from "./types.ts";

export type EmailMessage = Email.EmailMessage;

export const EmailAddress = Schema.String.check(
  Schema.isPattern(/^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/u, {
    message: "Expected an email address",
  }),
);

/** The limits are those of Cloudflare Email Service. */
export const EmailSubject = Schema.NonEmptyString.check(
  Schema.isMaxLength(998),
  Schema.isPattern(/^[^\r\n]*$/u, { message: "Expected one line" }),
);

export const EmailMessage = Schema.Struct({
  to: Schema.Union([
    EmailAddress,
    Schema.Array(EmailAddress).check(Schema.isNonEmpty(), Schema.isMaxLength(50)),
  ]),
  subject: EmailSubject,
  text: Schema.NonEmptyString,
  html: Schema.optionalKey(Schema.NonEmptyString),
  replyTo: Schema.optionalKey(EmailAddress),
}) satisfies Schema.Codec<Email.EmailMessage>;
