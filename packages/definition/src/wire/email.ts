/** A line with what it says and what that is, such as "Total" and "₹1,800". */
export type EmailRow = readonly [label: string, value: string];
type EmailLink = {
  readonly label: string;
  /** A whole address. A path means nothing in an email. */
  readonly url: string;
};

/**
 * A text of an email. What is an `address` becomes a link if it leads to the site. An address in any
 * other piece never does, because a visitor can have written it, such as in place of their name.
 */
export type EmailText = string | readonly (string | { readonly address: string })[];

type DesignPart =
  | { readonly heading: string }
  | { readonly button: EmailLink }
  /** A whole address and the words to show when pictures are off. */
  | { readonly picture: { readonly url: string; readonly alt: string } };

/** The parts a site's code can write. Leave an empty line between paragraphs. */
export type SiteEmailPart = DesignPart | { readonly text: string };

/**
 * What an email shows, one part after the other. The designed version and the plain one are both made
 * of it. All of it is text, so nothing in it can be HTML.
 */
export type EmailPart =
  | DesignPart
  /** Paragraphs with an empty line between them. */
  | { readonly text: EmailText }
  /** The same in small letters, for what only some readers need. */
  | { readonly small: string }
  | { readonly link: EmailLink }
  /** Something to type or copy. */
  | { readonly code: string }
  /** What was bought. */
  | { readonly things: readonly { readonly title: string; readonly detail?: string }[] }
  /** Amounts below each other, with what they add up to. */
  | { readonly table: readonly EmailRow[]; readonly total?: EmailRow }
  /** Longer values with their name above, such as an address or an answer. */
  | { readonly facts: readonly EmailRow[] };

/**
 * What an email is for: a code or a link that lets only its reader in, one of many letters that they
 * can stop, or anything else, such as a receipt.
 */
export type EmailPurpose = "code" | "letter" | "notice";

/** One email to one address. Pakshi has already written the HTML version. */
export interface OutgoingEmail {
  /**
   * Stays the same when Pakshi tries again. Pass it on if your service has idempotency keys, so that
   * nobody gets the email twice.
   */
  readonly id: string;
  /** Some services want letters apart from the rest, so that a code still arrives beside them. */
  readonly purpose: EmailPurpose;
  readonly from: { readonly name: string; readonly address: string };
  readonly to: string;
  readonly replyTo: string | null;
  /**
   * Where the reader stops these emails, or `null`. Send it as `List-Unsubscribe: <address>` with
   * `List-Unsubscribe-Post: List-Unsubscribe=One-Click`.
   */
  readonly unsubscribe: string | null;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  /** Such as an invoice. Mostly there are none. */
  readonly attachments: readonly EmailAttachment[];
}

export interface EmailAttachment {
  /** What the reader saves it as, such as "INV-2027-00012.pdf". */
  readonly name: string;
  /** Such as "application/pdf". */
  readonly type: string;
  /** What is in it, as Base64. */
  readonly content: string;
}

/** Trying again wouldn't help, for example because the address doesn't exist. */
export type EmailRefused = {
  /** The reason, for the staff of the site. */
  readonly refused: string;
};

/** Only request a retry when the service has confirmed it did not accept this email. */
export type EmailAnswer = EmailRefused | { readonly retry: true };

/** The sentences of a site message in one language. */
export interface EmailDefaults {
  readonly subject: string;
  readonly heading: string;
  readonly opening: string;
  readonly note?: string;
  /** Values that appear even if staff change the wording, each with its label in this language. */
  readonly facts: Readonly<Record<string, string>>;
}

/** A message in email.messages. Its name stays the same across revisions. */
export interface SiteEmailMessage<Fact extends string = string> {
  readonly title: string;
  /** What triggers this email, for staff. */
  readonly when: string;
  /** Increase this when earlier staff edits should no longer apply. */
  readonly revision: number;
  /** A fictional example for preview. Each value declares a string or number, required by default. */
  readonly example: Readonly<Record<string, string | number>>;
  /** Omit these rows when their values are absent. Totals and placeholders always need values. */
  readonly optional?: readonly Fact[];
  readonly editable: readonly Exclude<keyof EmailDefaults, "facts">[];
  /** A fixed button label per translation. Only previews and tests use the fictional address. */
  readonly action?: {
    readonly labels: Readonly<Record<string, string>>;
    readonly exampleUrl: string;
  };
  /** Place each sentence and fact once. Without a layout, the facts follow the wording. */
  readonly layout?: readonly (
    | "heading"
    | "opening"
    | "note"
    | "button"
    | { readonly facts: readonly [Fact, ...Fact[]] }
    | { readonly table: readonly Fact[]; readonly total: Fact }
  )[];
  /** By language. Write {name} for a required value in the example. Include the site's first language. */
  readonly defaults: Readonly<Record<string, EmailDefaults>>;
}
