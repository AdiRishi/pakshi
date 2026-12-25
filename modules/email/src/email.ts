import type { Call, Refusal, TextLanguage } from "@repo/runtime";
import type { Area } from "@repo/runtime/contract";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

interface EmailText {
  readonly subject: string;
  /** Plain paragraphs with an empty line between them. */
  readonly text: string;
}

interface Sending {
  /** An address, or "staff" for the members of staff who chose to get these. */
  readonly to: string;
  readonly replyTo?: string | undefined;
  /**
   * Of all emails with this name, only the first is sent, ever. Start it with the name of your
   * module, as in "payments:receipt:<id>".
   */
  readonly once?: string | undefined;
}

export interface NewEmail extends Sending, EmailText {
  /** Where the reader stops these emails with one click, for the button of their mail service. */
  readonly unsubscribe?: string | undefined;
}

/** An email in Pakshi's own words to people who work in Studio. */
export interface StaffEmail extends Sending {
  readonly texts: Readonly<Record<TextLanguage, EmailText>>;
  /** For an email to "staff" that says what only some of them may see: the area that their role needs. */
  readonly area?: Area;
  /** For somebody who has chosen none yet. Without it, it is the main language of the site. */
  readonly otherwise?: TextLanguage;
}

/**
 * Emails from the site to visitors and staff.
 *
 * @effect-expect-leaking Call
 */
export class Email extends Context.Service<
  Email,
  {
    /**
     * Saves the email, and the queue sends it. In a job or an event that runs again, the same email
     * isn't sent a second time.
     */
    readonly send: (email: NewEmail) => Effect.Effect<void, Refusal, Call>;
    /** The same, for each person in the language that they use Studio in. */
    readonly sendToStaff: (email: StaffEmail) => Effect.Effect<void, Refusal, Call>;
  }
>()("@repo/email/Email") {}
