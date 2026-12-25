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
  /**
   * Where the reader stops these emails, or `null`. Send it as `List-Unsubscribe: <address>` with
   * `List-Unsubscribe-Post: List-Unsubscribe=One-Click`.
   */
  readonly unsubscribe: string | null;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

/** Trying again wouldn't help, for example because the address doesn't exist. */
export interface EmailRefused {
  /** The reason, for the staff of the site. */
  readonly refused: string;
}
