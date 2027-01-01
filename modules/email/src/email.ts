import type { Permission } from "@repo/definition";
import type { Reader } from "@repo/definition/texts";
import type { EmailPart } from "@repo/definition/wire";
import type { Call, EmailKind, Refusal, TextLanguage } from "@repo/module/runtime";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import type { PreparedDraft } from "./changing/draw.ts";
import type { EmailSource } from "./delivery/source.ts";
import type { StaffReader } from "./staff-addresses.ts";

export const approvedBatchSize = 50;

export interface EmailDestination {
  readonly email: string;
  readonly accountId: string | null;
  readonly source: EmailSource | null;
}

interface Sending<To = string, Once = string> {
  readonly to: To;
  readonly source?: EmailSource;
  readonly template?: string;
  readonly test?: boolean;
  readonly replyTo?: string | undefined;
  /**
   * Of all emails with this name, only the first is sent, ever. Start it with the name of your
   * module, as in "payments:receipt:<id>".
   */
  readonly once?: Once | undefined;
  /**
   * Whether it holds what only its reader may know: a code, or a link that lets them in without a
   * password. Its subject and its text are then nowhere in the database, so neither staff nor a backup
   * have them, and nobody can send it again. `until` is when it stops working, in milliseconds since
   * 1970, and after that Pakshi stops trying. `null` if it doesn't.
   */
  readonly secret:
    | false
    | {
        readonly until: number | null;
        /** Somebody waits for it at this moment, so they hear if it couldn't go out within seconds. */
        readonly isAwaited?: boolean;
      };
  /** Files that hang on it, such as an invoice. */
  readonly attachments?: readonly Attachment[];
}

/** A file in the site's bucket. The email goes out without one that is gone by then. */
export interface Attachment {
  /** What the reader saves it as. */
  readonly name: string;
  /** Such as "application/pdf". */
  readonly type: string;
  readonly key: string;
}

/** An email in words that somebody has written already. */
export interface NewEmail extends Sending<
  string | { readonly staff: Permission },
  string | { readonly key: string; readonly destination: string }
> {
  /** Library files to keep until the delivery leaves history. */
  readonly pictures?: readonly string[];
  readonly subject: string;
  readonly parts: readonly EmailPart[];
  /** Of its words, or `null` if nobody knows. */
  readonly language: string | null;
  /** Where the reader stops these emails with one click, for the button of their mail service. */
  readonly unsubscribe?: string | undefined;
}

interface ToVisitor extends Sending {
  /** Who reads it, in the language of what it is about. */
  readonly reader: Reader;
}
interface ToStaff extends Sending {
  /** Shared by the separate calls that notify staff about one event. */
  readonly communication?: string;
  /** For an email to "staff" that says what only some of them may see: the permission that they need. */
  readonly needs?: Permission;
  /** For somebody who has chosen no language yet. Without it, it is the main one of the site. */
  readonly otherwise?: TextLanguage;
}
/** What `defineEmail` gives, as far as sending needs it. */
type Kind<Facts> = Pick<EmailKind<Facts>, "id" | "labels" | "texts" | "write" | "canChange">;

/**
 * Emails from the site to visitors and staff.
 *
 * @effect-expect-leaking Call
 */
export class Email extends Context.Service<
  Email,
  {
    /** Keep earlier deliveries with their owner when an address changes or a guest joins. */
    readonly keepRecipient: (
      account: string,
      from: { readonly address: string } | { readonly account: string },
    ) => readonly Statement<object>[];
    /** Erasing a record by address leaves mail linked to other records. Account erasure covers both. */
    readonly forgetRecipients: (
      addresses: Statement<object>,
      account?: string,
    ) => readonly Statement<object>[];
    /** Run with a permanent deletion so a reused record ID cannot reopen an old link. */
    readonly forgetSources: (
      collection: string,
      ids: Statement<object>,
    ) => readonly Statement<object>[];
    /**
     * Saves the email, and a job sends it. In a job or an event that runs again, the same email
     * isn't sent a second time.
     */
    readonly send: (email: NewEmail) => Effect.Effect<void, Refusal, Call>;
    /** Queue a batch from one approval. Reuse its communication and original destinations on retry. */
    readonly queueApproved: (batch: {
      readonly communication: string;
      readonly draft: typeof PreparedDraft.Type;
      readonly destinations: readonly EmailDestination[];
    }) => Effect.Effect<void, Refusal, Call>;
    /** Tells a visitor what happened, with the words that staff put into that email. */
    readonly tell: <Facts>(
      kind: Kind<Facts>,
      facts: Facts,
      sending: ToVisitor,
    ) => Effect.Effect<void, Refusal, Call>;
    /**
     * Tells staff, each person in the language that they use Studio in. `factsFor` gives what this
     * one may know, such as no amounts to whoever doesn't see money. `null` is for somebody who gets
     * no email.
     */
    readonly tellStaff: <Facts>(
      kind: Kind<Facts>,
      factsFor: (reader: StaffReader) => Facts | null,
      sending: ToStaff,
    ) => Effect.Effect<void, Refusal, Call>;
  }
>()("@repo/email/Email") {}
