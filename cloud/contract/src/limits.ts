/** Receipts and other notices that a project may send in a day, until an administrator says otherwise. */
export const usualEmailsADay = 1_000;
/** A mistake in a site can send as many. Cloudflare has a limit for the whole account beside it. */
export const mostEmailsADay = 1_000_000;

/**
 * How much the projects may use. It counts receipts and other notices, and a project may send twice as
 * many letters. Codes for signing in have a number of their own.
 */
export interface Limits {
  readonly forAll: number;
  /** Projects with a number of their own. */
  readonly sites: readonly { readonly name: string; readonly emailsADay: number }[];
}
