export interface EmailMessage {
  /** One address, or up to 50. Everyone sees the other addresses. */
  readonly to: string | readonly string[];
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
  readonly replyTo?: string;
}
