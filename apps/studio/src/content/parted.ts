import {
  type FieldDefinition,
  type Fields,
  hasOwnWords,
  isTranslated,
  keyOfWords,
  labelOf,
  wordsKeyOf,
  wordsOfThose,
} from "@repo/definition";
import type { Json } from "@repo/definition/wire";

import type { Describe, Titles } from "../fields/describe.ts";
import { isBlank, type Item, readItems, readText, type Values } from "../fields/values.ts";
import { partsOf, readIn, shared } from "./draft.ts";

const withInside = (
  field: FieldDefinition,
  change: (fields: Fields) => Fields,
): FieldDefinition => {
  if (field.kind === "list" || field.kind === "group")
    return { ...field, fields: change(field.fields) };
  if (field.kind !== "blocks") return field;
  const types = Object.entries(field.types).map(([type, fields]) => [type, change(fields)]);
  return { ...field, types: Object.fromEntries(types) };
};

/** A list or a group with only what all languages share in it. */
const sharedPart = (field: FieldDefinition): FieldDefinition =>
  withInside(field, (fields) =>
    Object.fromEntries(
      Object.entries(fields).flatMap(([name, one]) =>
        isTranslated(one) ? [] : [[name, hasOwnWords(one) ? sharedPart(one) : one]],
      ),
    ),
  );

/** The same with only the words of one language, by the keys that a draft has for them. */
const wordsPart = (field: FieldDefinition): FieldDefinition =>
  withInside(field, (fields) =>
    Object.fromEntries(
      Object.entries(fields).flatMap(([name, one]): [string, FieldDefinition][] => {
        if (isTranslated(one)) return [[name, one]];
        if (!hasOwnWords(one)) return [];
        return [[wordsKeyOf(name), { ...wordsPart(one), label: labelOf(name, one) }]];
      }),
    ),
  );

/** What stands under a key of a draft: a field, or the part of it that is the same for everybody. */
export function fieldAt(fields: Fields, key: string): FieldDefinition | undefined {
  const { language, name } = partsOf(key);
  const field = fields[name];
  if (!field || !hasOwnWords(field)) return field;
  return language === shared ? sharedPart(field) : wordsPart(field);
}

/** The field of which only the words of one language are under a key. */
export function wordsAt(fields: Fields, key: string) {
  const { language, name } = partsOf(key);
  const field = fields[name];
  return language !== shared && field && hasOwnWords(field) ? field : undefined;
}

/** The items in which somebody has written, each with only that. The Runtime names every text. */
const written = (items: readonly Item[]): readonly Item[] =>
  items.flatMap(({ id, type, ...words }) => {
    const said = Object.entries(words).flatMap(([name, value]): [string, Json][] => {
      if (keyOfWords(name) === undefined) return isBlank(value) ? [] : [[name, value]];
      const inside = written(readItems(value));
      return inside.length ? [[name, inside]] : [];
    });
    if (!said.length) return [];
    return [{ id, ...(type !== undefined && { type }), ...Object.fromEntries(said) }];
  });

/** What stands under a key, without the words of items that `now` doesn't have. */
export function seenAt(fields: Fields, values: Values, key: string, now: Values): Json | undefined {
  const field = wordsAt(fields, key);
  if (!field) return values[key];
  const items = now[`${shared}/${partsOf(key).name}`] ?? null;
  return written(readItems(wordsOfThose(field, items, values[key] ?? [], (name) => name)));
}

/**
 * What the items of a page are called, by their ID: the first text in each, in the first of these
 * languages that has one. What all languages share may have no text at all.
 */
export function namesIn(
  fields: Fields,
  all: Values,
  languages: readonly string[],
  describe: Describe,
  titles: Titles,
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  const visit = (field: FieldDefinition, items: readonly Item[]) => {
    if (field.kind !== "list" && field.kind !== "blocks") return;
    for (const item of items) {
      const inside =
        field.kind === "list" ? field.fields : (field.types[readText(item.type) ?? ""] ?? {});
      const said = Object.entries(inside)
        .map(([name, one]) => (one.kind === "text" ? describe(one, item[name], titles) : ""))
        .find(Boolean);
      if (said && !names.has(item.id)) names.set(item.id, said);
      for (const [name, one] of Object.entries(inside))
        if (hasOwnWords(one)) visit(one, readItems(item[name]));
    }
  };
  for (const language of languages)
    for (const [name, field] of Object.entries(fields))
      if (hasOwnWords(field)) visit(field, readItems(readIn(fields, all, name, language)));
  return names;
}
