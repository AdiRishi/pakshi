import { fillIn, type Reader, write } from "@repo/definition/texts";
import type { EmailPart, EmailText } from "@repo/definition/wire";
import type { EmailContent, EmailPlace, ShownEmail } from "@repo/module/runtime";

import { withAddresses } from "./addresses.ts";

/** What staff say in one email in one language. Pakshi says the rest. */
export type OwnTexts = { readonly [Place in EmailPlace]?: string };

export type Template<Services = never> = ShownEmail<Services> & {
  readonly languages: readonly string[];
  readonly readerFor: (language: string) => Reader;
  readonly defaults?: (reader: Reader) => OwnTexts;
};

/** Puts the sentences into their places, and what must be in the email below them. */
export function writeEmail(
  { id, texts, defaults }: Pick<Template, "id" | "texts" | "defaults">,
  { values, instead = {}, url, parts }: EmailContent,
  reader: Reader,
  own: OwnTexts = {},
) {
  const chosen = defaults ? { ...defaults(reader), ...own } : own;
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
  const label = say("button");
  const all: readonly EmailPart[] = [
    { heading: say("heading") },
    { text: text("opening") },
    ...(say("note") ? [{ text: text("note") }] : []),
    ...(url !== undefined && label ? [{ button: { label, url } }] : []),
    ...parts,
  ];
  return { template: id, subject: say("subject"), parts: all, language: reader.tag };
}
