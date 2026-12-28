import type {
  EmailAnswer,
  EmailAttachment,
  EmailPurpose,
  EmailRefused,
  OutgoingEmail,
} from "@repo/definition/wire";

export type { EmailAnswer, EmailAttachment, EmailPurpose, EmailRefused, OutgoingEmail };

export interface EmailProvider<Secret extends string = string> {
  /** Names of the keys that it needs, such as "RESEND_KEY". `pakshi secret set` stores their values. */
  readonly secrets: readonly Secret[];
  /**
   * Return nothing when your service accepts the email, or `{ refused: reason }` for a permanent
   * refusal. Return `{ retry: true }` only when your service confirms it did not accept the email
   * and a later attempt could work. Pakshi retries with the same email ID.
   * If you throw, Pakshi cannot confirm acceptance and stops to avoid sending a duplicate.
   */
  readonly send: (
    email: OutgoingEmail,
    secrets: { readonly [Name in Secret]: string },
  ) => Promise<EmailAnswer | void>;
}

/** Sends the emails of a site through another service than Cloudflare. */
export const defineEmailProvider = <const Secret extends string>(
  provider: EmailProvider<Secret>,
): EmailProvider<Secret> => provider;
