import { call, calls } from "@repo/module/contract";
import * as Schema from "effect/Schema";

/** What `site.email` asks the Runtime for. */
export const EmailCalls = calls(
  /** Answers once the email is saved. It goes out right after that. */
  call("email.send", {
    input: {
      /** An address, or "staff". */
      to: Schema.String,
      subject: Schema.String,
      text: Schema.String,
      replyTo: Schema.NullOr(Schema.String),
      unsubscribe: Schema.NullOr(Schema.String),
      once: Schema.NullOr(Schema.NonEmptyString),
      secret: Schema.Boolean,
    },
    output: Schema.Void,
    log: "never",
  }),
);
