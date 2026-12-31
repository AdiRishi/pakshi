import { fillIn, type Reader, write } from "@repo/definition/texts";
import type { EmailPart, EmailRow, EmailText, SiteEmailMessage } from "@repo/definition/wire";
import type { EmailContent, EmailPlace, ShownEmail } from "@repo/module/runtime";

import { withAddresses } from "./addresses.ts";

/** What staff say in one email in one language. Pakshi says the rest. */
export type OwnTexts = { readonly [Place in EmailPlace]?: string };

export type Template<Services = never> = ShownEmail<Services> & {
  readonly languages: readonly string[];
  readonly readerFor: (language: string) => Reader;
  readonly message?: SiteEmailMessage;
};

export function messageWords(message: SiteEmailMessage, reader: Reader): OwnTexts {
  const { subject, heading, opening, note } = message.defaults[reader.tag]!;
  return { subject, heading, opening, ...(note !== undefined && { note }) };
}

function messageParts(
  { defaults, layout }: SiteEmailMessage,
  words: Record<"heading" | "opening" | "note" | "button", readonly EmailPart[]>,
  values: EmailContent["values"],
  reader: Reader,
): readonly EmailPart[] {
  const { facts } = defaults[reader.tag]!;
  const row = (key: string): EmailRow => [facts[key]!, fillIn(`{${key}}`, values, reader)];
  const rows = (keys: readonly string[]) =>
    keys.filter((key) => Object.hasOwn(values, key) && values[key] !== "").map(row);
  const order = layout ?? (["heading", "opening", "note", { facts: Object.keys(facts) }] as const);
  return order.flatMap((part): readonly EmailPart[] => {
    if (typeof part === "string") return words[part];
    if ("facts" in part) {
      const present = rows(part.facts);
      return present.length ? [{ facts: present }] : [];
    }
    return [{ table: rows(part.table), total: row(part.total) }];
  });
}

/** Resolves the wording and protected parts before the message is queued. */
export function writeEmail(
  { id, texts, message }: Pick<Template, "id" | "texts" | "message">,
  { values, instead = {}, url, parts }: EmailContent,
  reader: Reader,
  own: OwnTexts = {},
) {
  const chosen = message ? { ...messageWords(message, reader), ...own } : own;
  const say = (place: EmailPlace) => {
    const only = instead[place];
    if (only !== undefined) return only;
    const theirs = chosen[place];
    if (theirs !== undefined) return fillIn(theirs, values, reader);
    const key = texts[place];
    return key === undefined ? "" : write({ key, values }, reader);
  };
  /** With links in what the site or its staff wrote. Pakshi's own sentences have none. */
  const text = (place: EmailPlace): EmailText => {
    const only = instead[place];
    if (only !== undefined) return withAddresses(only);
    const theirs = chosen[place];
    return theirs === undefined
      ? say(place)
      : withAddresses(theirs, (piece) => fillIn(piece, values, reader));
  };
  const label = message ? message.action?.labels[reader.tag] : say("button");
  const words = {
    heading: [{ heading: say("heading") }],
    opening: [{ text: text("opening") }],
    note: say("note") ? [{ text: text("note") }] : [],
    button: url !== undefined && label ? [{ button: { label, url } }] : [],
  };
  const all: readonly EmailPart[] = message
    ? messageParts(message, words, values, reader)
    : [...words.heading, ...words.opening, ...words.note, ...words.button, ...parts];
  return { template: id, subject: say("subject"), parts: all, language: reader.tag };
}
