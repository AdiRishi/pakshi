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
    /**
     * For letters to many people: the address of a page where this reader stops them, as in
     * `reader.link.url`. Gmail and others then show a button of their own, which sends a POST there
     * without cookies, so that page needs a server route that answers it. Name the address in `text` too.
     */
    unsubscribe?: string;
    once?: string;
    /**
     * For what only the reader may know, such as a code of your own. If the email fails, staff then see
     * who didn't get it and not what it says, and they can't send it again. Pakshi does the same
     * with its own codes and links. Refusals: "too_many", if it can't be sent just now.
     */
    secret?: boolean;
  }): Promise<void>;
}

export const emailClient = ({ ask }: Scope): Email => ({
  send: async ({
    to,
    subject,
    text,
    replyTo = null,
    unsubscribe = null,
    once = null,
    secret = false,
  }) => ask("email.send", { to, subject, text, replyTo, unsubscribe, once, secret }),
});
