import type { Scope } from "../scope.ts";
export interface Email {
  /**
   * Returns once it is queued. In src/handlers, a repeated run doesn't send it again. Pass `once` to
   * send it a single time across different runs, as in `once: "reminder:" + guest.id`.
   */
  send(message: {
    /** An address, or "staff" for the people who run the site. They choose in Studio who gets these. */ to:
      | "staff"
      | (string & {});
    subject: string;
    /** Plain paragraphs. An empty line starts a new one. Pakshi adds the site's name and turns web addresses into links. */ text: string;
    replyTo?: string;
    once?: string;
  }): Promise<void>;
}

export const emailClient = ({ ask }: Scope): Email => ({
  send: async ({ to, subject, text, replyTo = null, once = null }) =>
    ask("email.send", { to, subject, text, replyTo, once }),
});
