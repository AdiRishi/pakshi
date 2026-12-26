import { type FieldDefinition, labelOf, sentByVisitors } from "@repo/definition";
import { textIn, type Stored } from "@repo/fields";

import { type Collection, describingFields } from "../schema/layout.ts";
import type { clockOf } from "../titles/title.ts";

/**
 * What a stranger wrote goes to others in our name only if it can be a name. A full stop ends a word,
 * as in "Dr. Rao", so nothing here is an address on the web. Persian and Hindi names need the joiners.
 */
const canBeName = /^(?=.{1,50}$)(?:[\p{L}\p{M}\p{Join_Control} '’-]|\.(?= |$))+$/u;

/** What a mail program would make a link of, also with the full stops of Chinese and Japanese. */
const addressesIn = (text: string) =>
  text.match(/[\p{L}\p{M}\p{N}-]+[.。．｡]\p{L}[\p{L}\p{M}\p{N}-]+/gu) ?? [];

const isPrivate = (field: FieldDefinition) => "private" in field && field.private === true;

/** Where the reply goes: the visitor's address, if the form asks for one that emails may have. */
export const addressField = (form: Collection) =>
  describingFields(form).find(
    ({ field }) => field.kind === "text" && field.format === "email" && !isPrivate(field),
  );

/** What a reply can repeat, with its label: what is short, and no private answer. */
export const valuesFor = ({ definition }: Collection): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(sentByVisitors(definition.fields)).flatMap(([name, field]) => {
      const isShort =
        (field.kind === "text" && !field.multiline && !field.format) ||
        (field.kind === "select" && !field.many) ||
        ["date", "datetime", "time", "number"].includes(field.kind);
      return isShort && !isPrivate(field) ? [[name, labelOf(name, field)]] : [];
    }),
  );

/**
 * One without a value goes with the space before it, as in "Hello {name},". At the beginning of a
 * line it goes with the comma after it.
 */
const putInto = (words: string, valueOf: (name: string) => string) =>
  words
    .split("\n")
    .map((line) => {
      const filled = line.replaceAll(
        /([ \u00a0]*)\{(\w+)\}/gu,
        (_, space: string, name: string) => {
          const value = valueOf(name);
          return value && space + value;
        },
      );
      const first = /^\{(\w+)\}/u.exec(line)?.[1];
      if (first === undefined || valueOf(first)) return filled;
      const rest = filled.replace(/^[\s\p{Po}]+/u, "");
      return rest.charAt(0).toUpperCase() + rest.slice(1);
    })
    .join("\n");

/**
 * Puts the answers of a visitor into the words of staff. Anybody can write anybody's address into a
 * form, so nobody gets an address on the web that isn't from staff or from the site.
 */
export function fillIn<Place extends string>(
  words: Readonly<Record<Place, string>>,
  form: Collection,
  stored: Stored,
  clock: ReturnType<typeof clockOf>,
): Readonly<Record<Place, string>> {
  const known = new Set(Object.values<string>(words).flatMap(addressesIn));
  const values = new Map<string, string>();
  for (const name of Object.keys(valuesFor(form))) {
    const field = form.definition.fields[name];
    if (!field) continue;
    const said = textIn(name, field, stored, { ...clock, nameOf: () => undefined }).trim();
    if (field.kind !== "text") for (const address of addressesIn(said)) known.add(address);
    if (field.kind !== "text" || canBeName.test(said)) values.set(name, said);
  }
  const fill = (valueOf: (name: string) => string) =>
    // SAFETY: It has the same places.
    Object.fromEntries(
      Object.entries<string>(words).map(([place, said]) => [place, putInto(said, valueOf)]),
    ) as Record<Place, string>;
  const filled = fill((name) => values.get(name) ?? "");
  // Two answers beside each other can still make one.
  const isSafe = Object.values<string>(filled)
    .flatMap(addressesIn)
    .every((address) => known.has(address));
  return isSafe ? filled : fill(() => "");
}
