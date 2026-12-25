/** One email to one address. Pakshi has already written the HTML version. */
export interface OutgoingEmail {
  /**
   * Stays the same when Pakshi tries again. Pass it on if your service has idempotency keys, so that
   * nobody gets the email twice.
   */
  readonly id: string;
  readonly from: { readonly name: string; readonly address: string };
  readonly to: string;
  readonly replyTo: string | null;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

/** Trying again wouldn't help, for example because the address doesn't exist. */
export interface EmailRefused {
  /** The reason, for the staff of the site. */
  readonly refused: string;
}

export interface EmailProvider<Secret extends string = string> {
  /** Names of the keys that it needs, such as "RESEND_KEY". `pakshi secret set` stores their values. */
  readonly secrets: readonly Secret[];
  /**
   * Returns nothing once your service has the email. If it throws, Pakshi tries again for some hours.
   */
  readonly send: (
    email: OutgoingEmail,
    secrets: { readonly [Name in Secret]: string },
  ) => Promise<EmailRefused | void>;
}

/** Sends the emails of a site through another service than Cloudflare. */
export const defineEmailProvider = <const Secret extends string>(
  provider: EmailProvider<Secret>,
): EmailProvider<Secret> => provider;
