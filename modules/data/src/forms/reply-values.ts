import { type FieldDefinition, labelOf } from "@repo/definition";
import { textIn, type Stored } from "@repo/fields";

import type { Collection } from "../schema/layout.ts";
import type { clockOf } from "../titles/title.ts";

/** An address on the web, which a stranger must not be able to send to others in our name. */
const link = /[\p{L}\p{N}-]{2,}\.\p{L}{2,}/u;
/** Enough for a name. */
const longest = 100;

const isPrivate = (field: FieldDefinition) => "private" in field && field.private === true;

/** Where the reply goes: the visitor's address, if the form asks for one that emails may have. */
export const addressField = ({ fields }: Collection) =>
  [...fields.values()].find(
    ({ field }) => field.kind === "text" && field.format === "email" && !isPrivate(field),
  );

/** What a reply can repeat, with its label: what is short, and no private answer. */
export const valuesFor = ({ definition }: Collection): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(definition.fields).flatMap(([name, field]) => {
      const isShort =
        (field.kind === "text" && !field.multiline && !field.format) ||
        (field.kind === "select" && !field.many) ||
        ["date", "datetime", "time", "number"].includes(field.kind);
      return isShort && !isPrivate(field) ? [[name, labelOf(name, field)]] : [];
    }),
  );

/**
 * Puts the answers of a visitor into the words of staff. Anybody can write anybody's address into a
 * form, so an answer that looks like a link is left out.
 */
export function fillIn(
  words: string,
  form: Collection,
  stored: Stored,
  clock: ReturnType<typeof clockOf>,
) {
  const values = valuesFor(form);
  return words.replaceAll(/\{(\w+)\}/gu, (whole, name: string) => {
    const field = form.definition.fields[name];
    if (!field || values[name] === undefined) return whole;
    const said = textIn(name, field, stored, { ...clock, nameOf: () => undefined });
    return link.test(said) ? "" : said.slice(0, longest);
  });
}
