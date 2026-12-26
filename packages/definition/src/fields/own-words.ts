import type { Json } from "../wire/wire.ts";
import type { FieldDefinition, Fields } from "./fields.ts";

/**
 * A list, sections or a group can be the same in every language while a text in each item isn't.
 * Then the languages share the items, with their order and everything that isn't translated. Each
 * language only keeps its words: items with the same ID and what is translated in them.
 */

/** Values by what their field is kept under: its name, or a key of the database. */
type Kept<Value = Json> = { readonly [key: string]: Value };
/** The same while it is put together. */
interface Making {
  [key: string]: Json;
}
type KeyOf = (name: string, field: FieldDefinition) => string;
type Holder = Extract<FieldDefinition, { kind: "list" | "blocks" | "group" }>;

/** Whether each language has its own value. The others have one for all languages. */
export const isTranslated = (field: FieldDefinition) =>
  "translated" in field && field.translated === true;

const isHolder = (field: FieldDefinition): field is Holder =>
  field.kind === "list" || field.kind === "blocks" || field.kind === "group";
const fieldSetsIn = (field: Holder): readonly Fields[] =>
  field.kind === "blocks" ? Object.values(field.types) : [field.fields];

/** Whether the languages share what stands in this field, and each has words of its own in it. */
export const hasOwnWords = (field: FieldDefinition): boolean =>
  !isTranslated(field) &&
  isHolder(field) &&
  fieldSetsIn(field).some((fields) => Object.values(fields).some(differsByLanguage));
export const differsByLanguage = (field: FieldDefinition) =>
  isTranslated(field) || hasOwnWords(field);

/** Where a language keeps its words in a value that all of them share. */
export const wordsKeyOf = (key: string) => `${key}:own`;
/** The key of the shared value, if this is one for the words in it. */
export const keyOfWords = (key: string) => /^(.*):own$/su.exec(key)?.[1];

const isKept = (value: Json | undefined): value is Kept =>
  value instanceof Object && !Array.isArray(value);
/** The items of a list, or a group as the only one. */
const itemsIn = (value: Json | undefined): readonly Kept[] =>
  (Array.isArray(value) ? value : [value]).filter(isKept);
const shapedLike = <Value extends Json>(value: Value, items: readonly Kept[]) =>
  // SAFETY: A list stays a list, and a group stays the one that it was.
  (Array.isArray(value) ? items : (items[0] ?? null)) as Value;
const nameIn = (value: Json | undefined) => (typeof value === "string" ? value : "");
const fieldsOfItem = (field: Holder, item: Kept): Fields =>
  field.kind === "blocks" ? (field.types[nameIn(item["type"])] ?? {}) : field.fields;

interface Divided<Value> {
  readonly shared: Value;
  /** The items with words of this language, each with nothing else but its ID and its type. */
  readonly own: readonly Kept[];
}

/**
 * Parts a value into what all languages share and the words of the one that it was written in. With
 * `before`, the words of an item that is gone stay, so that whoever brings it back finds them again.
 */
export function divideWords<Value extends Json>(
  field: FieldDefinition,
  value: Value,
  keyOf: KeyOf,
  before?: Json,
): Divided<Value> {
  if (!hasOwnWords(field) || !isHolder(field)) return { shared: value, own: [] };
  const known = itemsIn(before);
  const own = known.filter(({ id }) => !itemsIn(value).some((item) => item["id"] === id));
  const items = itemsIn(value).map((item) => {
    const had = known.find(({ id }) => id === item["id"]);
    const shared: Making = { ...item };
    const words: Making = {};
    for (const [name, inner] of Object.entries(fieldsOfItem(field, item))) {
      const key = keyOf(name, inner);
      const inside = item[key];
      if (inside === undefined) continue;
      if (isTranslated(inner)) {
        words[key] = inside;
        delete shared[key];
        continue;
      }
      const parts = divideWords(inner, inside, keyOf, had?.[wordsKeyOf(key)]);
      shared[key] = parts.shared;
      if (parts.own.length) words[wordsKeyOf(key)] = parts.own;
    }
    const { id, type } = item;
    if (Object.keys(words).length)
      own.push({ ...(id !== undefined && { id }), ...(type !== undefined && { type }), ...words });
    return shared;
  });
  // In an order of their own, so that moving an item changes no language.
  const inOrder = own.toSorted((one, other) => (nameIn(one["id"]) < nameIn(other["id"]) ? -1 : 1));
  return { shared: shapedLike(value, items), own: inOrder };
}

/**
 * A value with what all languages share in its items, also where somebody who only wrote the words of
 * one language left it out. Whoever wants to empty a part of an item writes `null`.
 */
export function withLeftOut<Value extends Json>(
  field: FieldDefinition,
  value: Value,
  was: Json | undefined,
  keyOf: KeyOf,
): Value {
  if (!hasOwnWords(field) || !isHolder(field)) return value;
  const items = itemsIn(value).map((item) => {
    const had = itemsIn(was).find(({ id }) => id === item["id"]) ?? {};
    const whole: Making = { ...item };
    for (const [name, inner] of Object.entries(fieldsOfItem(field, item))) {
      const key = keyOf(name, inner);
      const before = had[key];
      if (isTranslated(inner) || before === undefined) continue;
      const written = item[key];
      whole[key] = written === undefined ? before : withLeftOut(inner, written, before, keyOf);
    }
    return whole;
  });
  return shapedLike(value, items);
}

/** The words of a language without those of items that are gone. */
export const wordsOfThose = (
  field: FieldDefinition,
  shared: Json,
  own: Json,
  keyOf: KeyOf,
): readonly Kept[] => {
  const kept = { shared: { value: shared }, own: { [wordsKeyOf("value")]: own } };
  return divideWords(field, valueIn(field, "value", kept, keyOf) ?? null, keyOf).own;
};

export interface InLanguages<Value = Json> {
  readonly shared: Kept<Value>;
  /** What the language has that somebody reads. */
  readonly own: Kept<Value>;
  /**
   * What every language has, in the order of the site. A field that has stopped being translated
   * takes the value of the first one that has any.
   */
  readonly all?: readonly Kept<Value>[];
  /** What was shared before its field was translated belongs to the first language. */
  readonly isFirst?: boolean;
}

/**
 * A value as one language reads it. It also finds what is still kept from before a field was
 * translated, or from when it was. `undefined` if nobody has written any.
 */
export function valueIn<Value extends Json>(
  field: FieldDefinition,
  key: string,
  { shared, own, all = [], isFirst = false }: InLanguages<Value>,
  keyOf: KeyOf,
): Value | undefined {
  const words = own[wordsKeyOf(key)];
  if (isTranslated(field)) {
    if (own[key] !== undefined) return own[key];
    const base = shared[key];
    return base !== undefined && (isFirst || words !== undefined)
      ? overlaid(base, words)
      : undefined;
  }
  const kept = shared[key] === undefined ? all : [shared];
  const base = (kept.find((one) => (one[key] ?? null) !== null) ?? kept[0])?.[key];
  if (!isHolder(field) || base === undefined || base === null) return base;
  const wordsFor = (one: Kept, item: Kept) =>
    itemsIn(one[wordsKeyOf(key)] ?? one[key]).find(({ id }) => id === item["id"]) ?? {};
  const items = itemsIn(base).map((item) => {
    const inside: InLanguages = {
      shared: item,
      own: wordsFor(own, item),
      all: all.map((one) => wordsFor(one, item)),
      isFirst,
    };
    const joined: Making = { ...item };
    for (const [name, inner] of Object.entries(fieldsOfItem(field, item))) {
      const innerKey = keyOf(name, inner);
      const value = valueIn(inner, innerKey, inside, keyOf);
      if (value === undefined) delete joined[innerKey];
      else joined[innerKey] = value;
    }
    return joined;
  });
  return shapedLike(base, items);
}

/** What a language read in a shared value, now that it has a value of its own. */
function overlaid<Value extends Json>(base: Value, words: Json | undefined): Value {
  if (words === undefined) return base;
  const items = itemsIn(base).map((item) => {
    const own = itemsIn(words).find(({ id }) => id === item["id"]) ?? {};
    const read = Object.entries(own).map(([key, value]): [string, Json] => {
      const shared = keyOfWords(key);
      return shared === undefined ? [key, value] : [shared, overlaid(item[shared] ?? null, value)];
    });
    return { ...item, ...Object.fromEntries(read) };
  });
  return shapedLike(base, items);
}
