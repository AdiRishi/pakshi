import type { Call, Refusal } from "@repo/runtime";
import type { Area } from "@repo/runtime/contract";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export interface NewEmail {
  /** An address, or "staff" for the members of staff who chose to get these. */
  readonly to: string;
  /** For an email to "staff" that says what only some of them may see: the area that their role needs. */
  readonly area?: Area;
  readonly subject: string;
  /** Plain paragraphs with an empty line between them. */
  readonly text: string;
  readonly replyTo?: string | undefined;
  /** Where the reader stops these emails with one click, for the button of their mail service. */
  readonly unsubscribe?: string | undefined;
  /**
   * Of all emails with this name, only the first is sent, ever. Start it with the name of your
   * module, as in "payments:receipt:<id>".
   */
  readonly once?: string | undefined;
}

/** Emails from the site to visitors and staff. */
export class Email extends Context.Service<
  Email,
  {
    /**
     * Saves the email, and the queue sends it. In a job or an event that runs again, the same email
     * isn't sent a second time.
     */
    readonly send: (email: NewEmail) => Effect.Effect<void, Refusal, Call>;
  }
>()("@repo/email/Email") {}
