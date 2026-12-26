import { fillIn, type Reader, write } from "@repo/definition/texts";
import type { EmailPart } from "@repo/definition/wire";
import type { EmailContent, EmailPlace, ShownEmail } from "@repo/module/runtime";

/** What staff say in one email in one language. Pakshi says the rest. */
export type OwnTexts = { readonly [Place in EmailPlace]?: string };

/** Puts the sentences into their places, and what must be in the email below them. */
export function writeEmail(
  { texts }: Pick<ShownEmail, "texts">,
  { values, instead = {}, url, parts }: EmailContent,
  reader: Reader,
  own: OwnTexts = {},
) {
  const say = (place: EmailPlace) => {
    const only = instead[place];
    if (only !== undefined) return only;
    const theirs = own[place];
    if (theirs !== undefined) return fillIn(theirs, values, reader);
    const key = texts[place];
    return key === undefined ? "" : write({ key, values }, reader);
  };
  const label = say("button");
  const note = say("note");
  const all: readonly EmailPart[] = [
    { heading: say("heading") },
    { text: say("opening") },
    ...(note ? [{ text: note }] : []),
    ...(url !== undefined && label ? [{ button: { label, url } }] : []),
    ...parts,
  ];
  return { subject: say("subject"), parts: all, language: reader.tag };
}
