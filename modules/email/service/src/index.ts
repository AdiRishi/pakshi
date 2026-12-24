import type { Invocation, JobError, Statement } from "@pakshi/runtime";
import type { EmailMessage } from "@repo/email-contract/site";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export type { EmailMessage } from "@repo/email-contract/site";

export class EmailError extends Schema.TaggedError<EmailError, { readonly brand: unique symbol }>()(
  "EmailError",
  {
    /** Staff may see this. It never contains an address. */
    message: Schema.String,
    /** Another attempt with the same message would fail too. */
    permanent: Schema.Boolean,
  },
) {}

/**
 * Sends email for the site and for other modules. Delivery is at least once, so a message
 * can arrive twice.
 */
export class Email extends Context.Service<
  Email,
  {
    /** Sends in the background and retries a failure. The queue holds the message until then. */
    readonly send: (message: EmailMessage) => Effect.Effect<void, JobError>;
    /** Like `send`, once the batch that contains this statement commits. */
    readonly save: (message: EmailMessage) => Effect.Effect<Statement, JobError, Invocation>;
    /**
     * Sends now, once, and stores nothing. Use it for a message that is secret or urgent, such
     * as a sign-in code, and in a job that keeps track of the outcome itself.
     */
    readonly deliver: (message: EmailMessage) => Effect.Effect<void, EmailError>;
  }
>()("email/Email") {}
