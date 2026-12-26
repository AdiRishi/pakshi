import type { SiteEmailPart } from "@repo/definition/wire";
import type { Problem } from "@repo/module/site";

import { permissionIn } from "../handlers/staff.ts";
import type { Scope } from "../scope.ts";

/** Whoever owns a record can be a person without an address. */
type Reachable<To> = [To] extends [NonNullable<To>]
  ? To extends "staff"
    ? Problem<'Name a permission, as in to: { staff: "people.read" }.'>
    : unknown
  : Problem<"This person may have no email address. Write to them only if there is one.">;

export interface Email<Permission extends string> {
  /**
   * Returns once it is queued. In src/handlers, a repeated run doesn't send it again. Pass `once` to
   * send it a single time across different runs, as in `once: "reminder:" + guest.id`.
   * A visitor can request 20 emails to addresses in ten minutes and 100 in a day. Further calls
   * fail with `too_many`. Messages to `{ staff: permission }` do not count toward either limit.
   */
  send<const To extends string | { readonly staff: Permission } | null | undefined>(
    message: Message & {
      /** An address, or the staff who have this permission and receive emails in Studio. */
      to: To & Reachable<To>;
    },
  ): Promise<void>;
}

type Message = {
  subject: string;
  replyTo?: string;
  /**
   * For optional notifications, such as reminders. Give each recipient a private URL that accepts
   * a POST without cookies to stop the notifications. Email apps can show an unsubscribe button.
   * Include the link in the message too. Cloudflare Email Service only sends transactional email.
   */
  unsubscribe?: string;
  once?: string;
  /**
   * For what only the reader may know, such as a code of your own. If the email fails, staff then see
   * who didn't get it and not what it says, and they can't send it again. Pakshi does the same
   * with its own codes and links. Refusals: "too_many", if it can't be sent just now.
   */
  secret?: boolean;
} & (
  | {
      /** Plain paragraphs, separated by an empty line. Pakshi links addresses on the site. */
      text: string;
      parts?: never;
    }
  | {
      /** Pakshi writes HTML and plain text from these parts. Use whole HTTPS addresses for buttons and pictures. */
      parts: readonly SiteEmailPart[];
      text?: never;
    }
);

export const emailClient = (scope: Scope) => ({
  send: async ({
    to,
    subject,
    parts,
    text,
    replyTo,
    unsubscribe,
    once,
    secret = false,
  }: Message & { readonly to: string | { readonly staff: string } }) =>
    scope.ask("email.send", {
      to: typeof to === "string" ? to : { staff: permissionIn(scope, to.staff) },
      subject,
      parts: text === undefined ? parts : [{ text }],
      replyTo: replyTo ?? null,
      unsubscribe: unsubscribe ?? null,
      once: once ?? null,
      secret,
    }),
});
