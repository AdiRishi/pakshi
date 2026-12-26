import type {
  EmailAttachment,
  EmailPurpose,
  EmailRefused,
  OutgoingEmail,
} from "@repo/definition/wire";

export type { EmailAttachment, EmailPurpose, EmailRefused, OutgoingEmail };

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
