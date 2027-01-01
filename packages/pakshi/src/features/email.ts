import type { SiteEmailMessage, SiteEmailPart } from "@repo/definition/wire";
import type { Problem } from "@repo/module/site";

import type { PermissionOf } from "../definition/permissions.ts";
import type { Language, SiteDefinition } from "../definition/site-definition.ts";
import { permissionIn } from "../handlers/staff.ts";
import { languageHere, type Scope } from "../scope.ts";

/** Whoever owns a record can be a person without an address. */
type Reachable<To> = [To] extends [NonNullable<To>]
  ? To extends "staff"
    ? Problem<'Name a permission, as in to: { staff: "people.read" }.'>
    : unknown
  : Problem<"This person may have no email address. Write to them only if there is one.">;

type ValueOf<Example> = Example extends number ? number : string;

type Values<M extends SiteEmailMessage> = {
  [Key in keyof M["example"]]: ValueOf<M["example"][Key]>;
};

type NamedValues<M extends SiteEmailMessage> = M extends {
  optional: readonly (infer Key extends keyof M["example"])[];
}
  ? Omit<Values<M>, Key> & Partial<Pick<Values<M>, Key>>
  : Values<M>;

type Destination<M> = M extends { action: object }
  ? {
      /** The real HTTPS address for this button. Never use a link that grants access by itself. */
      actionUrl: string;
    }
  : { actionUrl?: "action" extends keyof M ? string : never };

type Named<Messages extends Readonly<Record<string, SiteEmailMessage>>, Locale extends string> = {
  [Name in keyof Messages & string]: {
    message: Name;
    /** One delivery per message and key, even across revisions. A different recipient fails with condition. */
    once: string;
    /** Defaults to the page language, or the first site language in a handler. */
    language?: Locale;
    values: NamedValues<Messages[Name]>;
    replyTo?: string;
    unsubscribe?: string;
    subject?: never;
    text?: never;
    parts?: never;
    secret?: never;
  } & Destination<Messages[Name]>;
}[keyof Messages & string];

type NamedFor<S extends SiteDefinition> = S["email"] extends {
  messages: infer Messages extends Readonly<Record<string, SiteEmailMessage>>;
}
  ? Named<Messages, Language<S>>
  : never;

export interface Email<S extends SiteDefinition> {
  /**
   * Returns once it is queued. In src/handlers, a repeated run doesn't send it again. Pass `once` to
   * send it a single time across different runs, as in `once: "reminder:" + guest.id`.
   * A visitor can request 20 emails to addresses in ten minutes and 100 in a day. Further calls
   * fail with `too_many`. Messages to `{ staff: permission }` do not count toward either limit.
   */
  send<const To extends string | { readonly staff: PermissionOf<S> } | null | undefined>(
    message: (Message | NamedFor<S>) & {
      /** An address, or the staff who have this permission and receive emails in Studio. */
      to: To & Reachable<To>;
    },
  ): Promise<void>;
}

type Message = {
  message?: never;
  actionUrl?: never;
  language?: never;
  values?: never;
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
  send: async (
    input: (Message | Named<Record<string, SiteEmailMessage>, string>) & {
      readonly to: string | { readonly staff: string };
    },
  ) => {
    const { to, replyTo, unsubscribe } = input;
    const envelope = {
      to: typeof to === "string" ? to : { staff: permissionIn(scope, to.staff) },
      replyTo: replyTo ?? null,
      unsubscribe: unsubscribe ?? null,
    };
    if (input.message !== undefined)
      return scope.ask("email.send_named", {
        ...envelope,
        message: input.message,
        language: input.language ?? languageHere(scope.definition),
        once: input.once,
        values: input.values,
        ...(input.actionUrl !== undefined && { actionUrl: input.actionUrl }),
      });
    const { subject, parts, text, once, secret = false } = input;
    return scope.ask("email.send", {
      ...envelope,
      subject,
      parts: text === undefined ? parts : [{ text }],
      once: once ?? null,
      secret,
    });
  },
});
