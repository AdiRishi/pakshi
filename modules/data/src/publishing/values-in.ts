import {
  differsByLanguage,
  divideWords,
  type FieldDefinition,
  fieldIn,
  type Fields,
  hasOwnWords,
  type InLanguages,
  isTranslated,
  keyOfWords,
  type SiteDefinition,
  valueIn,
  withLeftOut,
  wordsKeyOf,
  wordsOfThose,
} from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import {
  itemsIn,
  keyOf,
  type Stored,
  storedOr,
  type StoredValue,
  withoutDropped,
} from "@repo/fields";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { Row } from "../contract/index.ts";
import { fieldsOf, type Collection } from "../schema/layout.ts";
import type { Draft } from "./draft.ts";

/** Values while they are put together. */
interface Making {
  [key: string]: StoredValue;
}
type Languages = SiteDefinition["languages"];

const inLanguage = (
  { shared, languages: written }: Draft,
  language: string,
  languages: Languages,
): InLanguages<StoredValue> => ({
  shared,
  own: written[language] ?? {},
  all: languages.map((one) => written[one] ?? {}),
  isFirst: language === languages[0],
});

/**
 * The values of an entry in one language. A field that became translated has its old value in the
 * first language, and one that no longer is keeps the text of the first language that has one.
 */
export function valuesIn(
  { definition }: Collection,
  draft: Draft,
  language: string,
  languages: Languages,
  read: "effective" | "written" = "effective",
): Stored {
  const kept = inLanguage(draft, language, languages);
  const values = Object.entries(fieldsOf(definition)).map(([name, field]) => {
    const key = keyOf(name, field);
    // A value that staff cleared is there, as `null`. Only one that nobody wrote isn't.
    return [
      key,
      valueIn(field, key, kept, keyOf) ??
        (read === "effective" ? storedOr(name, fieldIn(field, language), {}) : null),
    ];
  });
  return Object.fromEntries(values);
}

/**
 * What each part of a draft holds under the keys of its fields, with the language that wrote it: the
 * words of a language in a shared list are items like any other.
 */
export const partsOf = ({ shared, languages }: Draft): readonly (readonly [string, Stored])[] => [
  ["", shared],
  ...Object.entries(languages).map(([language, values]) => {
    const own = Object.entries(values).map(([key, value]) => [keyOfWords(key) ?? key, value]);
    return [language, Object.fromEntries(own)] as const;
  }),
];

/** A draft without the words of items that are gone. */
export function withoutGone({ definition }: Collection, draft: Draft): Draft {
  const parted = Object.entries(fieldsOf(definition)).filter(([, field]) => hasOwnWords(field));
  if (!parted.length) return draft;
  const languages = Object.entries(draft.languages).map(([language, values]) => {
    const kept: Making = { ...values };
    for (const [name, field] of parted) {
      const key = keyOf(name, field);
      const [shared, own] = [draft.shared[key], kept[wordsKeyOf(key)]];
      if (shared === undefined || own === undefined) continue;
      const left = wordsOfThose(field, shared, own, keyOf);
      if (left.length) kept[wordsKeyOf(key)] = left;
      else delete kept[wordsKeyOf(key)];
    }
    return [language, kept];
  });
  return { ...draft, languages: Object.fromEntries(languages) };
}

const readRows = Schema.decodeUnknownOption(Schema.Array(Schema.JsonObject));
const readObject = Schema.decodeUnknownOption(Schema.JsonObject);
const readUpload = Schema.decodeUnknownOption(Schema.Struct({ $file: Schema.Int }));

/** A file that came along, if the one that stands in its place came from the same upload. */
function knownFile(
  field: FieldDefinition | undefined,
  value: Json,
  was: StoredValue,
  same: readonly (readonly string[])[],
): Json {
  const upload = Option.getOrUndefined(readUpload(value));
  const there = upload && same[upload.$file];
  if (field?.kind === "file" && there?.some((id) => id === was)) return { $stored: { id: was } };
  if (field?.kind !== "image" || !Array.isArray(was)) return value;
  const [id = null, alt = null] = was;
  return there?.some((one) => one === id) ? { $image: { id, alt } } : value;
}

/**
 * The same values with an ID for each item, of the one that stands in its place, if none of them has
 * one. A test, an import and the site's code write the sections of a page once for each language, in
 * the same order, and the same again must be the same.
 */
export const withKnown = (
  fields: Fields,
  given: Row,
  was: Stored,
  /** For each file that came along, those that are there from the same upload. */
  same: readonly (readonly string[])[],
  aligned: Map<string, Stored> | undefined,
  path = "",
): Row =>
  Object.fromEntries(
    Object.entries(given).map(([name, value]) => {
      const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
      const there = (field && was[keyOf(name, field)]) ?? null;
      if (field?.kind !== "list" && field?.kind !== "blocks" && field?.kind !== "group")
        return [name, knownFile(field, value, there, same)];
      const known = itemsIn(field, there);
      if (field.kind === "group") {
        const group = Option.getOrUndefined(readObject(value));
        return [
          name,
          group
            ? withKnown(
                field.fields,
                group,
                known[0]?.values ?? {},
                same,
                aligned,
                path + name + ".",
              )
            : value,
        ];
      }
      const rows = Option.getOrUndefined(readRows(value));
      if (!rows) return [name, value];
      const areUnnamed = rows.every(({ id }) => id === undefined);
      return [
        name,
        rows.map((row, index) => {
          const item = areUnnamed ? known[index] : known.find(({ id }) => id === row["id"]);
          if (!item || (item.values["type"] ?? null) !== (row["type"] ?? null)) return row;
          const here = path + name + "." + (index + 1);
          if (areUnnamed) aligned?.set(here, item.values);
          return {
            id: item.id,
            ...withKnown(item.fields, row, item.values, same, aligned, here + "."),
          };
        }),
      ];
    }),
  );

interface Shorter {
  /** Such as "sections.2.questions". */
  readonly path: string;
  readonly given: number;
  readonly known: number;
}

/** The lists that leave out some of the items that there are, so that those would be gone. */
export const shorterIn = (
  fields: Fields,
  given: Row,
  was: Stored,
  place = "",
): readonly Shorter[] =>
  Object.entries(given).flatMap(([name, value]) => {
    const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
    if (!field || !hasOwnWords(field)) return [];
    const path = place + name;
    const known = itemsIn(field, was[keyOf(name, field)] ?? null);
    const group = field.kind === "group" && Option.getOrUndefined(readObject(value));
    const rows = group ? [group] : Option.getOrElse(readRows(value), () => []);
    const areNamed = rows.some(({ id }) => id !== undefined);
    const there = areNamed
      ? known.filter(({ id }) => rows.some((row) => row["id"] === id))
      : known.slice(0, rows.length);
    if (there.length < known.length) return [{ path, given: there.length, known: known.length }];
    return rows.flatMap((row, index) => {
      const item = areNamed ? known.find(({ id }) => id === row["id"]) : known[index];
      return item
        ? shorterIn(item.fields, row, item.values, group ? `${path}.` : `${path}.${index + 1}.`)
        : [];
    });
  });

/**
 * Adds what staff changed in one language. A value has one place: when its field gets languages or
 * loses them, the next change moves it, so that the old one can't come back.
 */
export function withChanges(
  { definition }: Collection,
  draft: Draft,
  changed: Stored,
  { language, languages }: { readonly language: string; readonly languages: Languages },
): Draft {
  const shared: Making = {
    ...withoutDropped(fieldsOf(definition), draft.shared),
  };
  const written = new Map(
    [...new Set([...languages, ...Object.keys(draft.languages)])].map((one) => [
      one,
      { ...draft.languages[one] },
    ]),
  );
  const own = written.get(language) ?? {};
  written.set(language, own);

  for (const [name, field] of Object.entries(fieldsOf(definition))) {
    const key = keyOf(name, field);
    const value = changed[key];
    if (value === undefined) continue;
    const wordsKey = wordsKeyOf(key);
    const readIn = (one: string) => valueIn(field, key, inLanguage(draft, one, languages), keyOf);
    const others = [...written].filter(([one]) => one !== language);

    if (isTranslated(field)) {
      // Each language gets a list of its own out of the one that they shared.
      if ([...written.values()].some((one) => wordsKey in one)) {
        for (const [one, values] of others) {
          const read = readIn(one);
          if (read !== undefined) values[key] = read;
        }
        for (const values of written.values()) delete values[wordsKey];
        delete shared[key];
      }
      own[key] = value;
      if (language === languages[0]) delete shared[key];
      continue;
    }

    // The words of an item that somebody takes out stay until the entry is published.
    const partsIn = (values: Stored, one: StoredValue) =>
      divideWords(field, one, keyOf, values[wordsKey]);
    const keepWords = (
      values: Record<string, StoredValue>,
      words: StoredValue & readonly Json[],
    ) => {
      delete values[key];
      delete values[wordsKey];
      if (words.length) values[wordsKey] = words;
    };
    for (const [one, values] of others) keepWords(values, partsIn(values, readIn(one) ?? null).own);
    const parts = partsIn(own, withLeftOut(field, value, readIn(language), keyOf));
    shared[key] = parts.shared;
    keepWords(own, parts.own);
  }
  return {
    shared,
    languages: Object.fromEntries([...written].filter(([, values]) => Object.keys(values).length)),
    seo: draft.seo,
  };
}

/**
 * The same draft with each value where its field is kept now. Parts of two drafts only fit together
 * once both are, because a release can have moved a field since either was saved.
 */
export function inPlace(
  collection: Collection,
  draft: Draft,
  /** What was shared before its field got languages only moves for the first language. */
  { language, languages }: { readonly language: string; readonly languages: Languages },
): Draft {
  const kept = inLanguage(draft, language, languages);
  const written = Object.entries(fieldsOf(collection.definition)).flatMap(([name, field]) => {
    const key = keyOf(name, field);
    const value = valueIn(field, key, kept, keyOf);
    return value === undefined ? [] : [[key, value] as const];
  });
  return withChanges(collection, draft, Object.fromEntries(written), { language, languages });
}

/**
 * A draft with one language as an earlier draft had it. What all languages share stays, also where
 * fields got languages or lost them in between.
 */
export function withLanguageOf(
  collection: Collection,
  draft: Draft,
  earlier: Draft,
  {
    language,
    languages,
    seen,
  }: {
    readonly language: string;
    readonly languages: Languages;
    /** What visitors read in this language, if the earlier draft is the one that is online. */
    readonly seen?: Stored | undefined;
  },
): Draft {
  const fields = Object.entries(fieldsOf(collection.definition)).map(
    ([name, field]) => [keyOf(name, field), field] as const,
  );
  const moved = inPlace(collection, draft, { language, languages });
  const was = inLanguage(earlier, language, languages);
  /** Visitors can read what another language published for all, which this version doesn't know. */
  const liveOf = (key: string, field: FieldDefinition) => {
    // Pakshi made an address where the version has none, and a copy needs another.
    const isMade = field.kind === "slug" && (earlier.shared[key] ?? null) === null;
    return isMade ? undefined : (seen?.[key] ?? undefined);
  };
  const own: Making = { ...was.own };
  for (const [key, field] of fields) {
    const wordsKey = wordsKeyOf(key);
    delete own[key];
    delete own[wordsKey];
    if (!differsByLanguage(field)) continue;
    if (isTranslated(field)) {
      const value = was.own[key];
      const read = seen ? liveOf(key, field) : valueIn(field, key, was, keyOf);
      if (value !== undefined) own[key] = value;
      else if (read !== undefined) own[key] = read;
      continue;
    }
    const value = valueIn(field, key, seen ? { ...was, isFirst: false } : was, keyOf) ?? null;
    const then = divideWords(field, value, keyOf, was.own[wordsKey]).own;
    // What visitors read wins, also where a list in an item got languages of its own.
    const words = seen ? divideWords(field, seen[key] ?? null, keyOf, then).own : then;
    if (words.length) own[wordsKey] = words;
  }
  return {
    shared: moved.shared,
    languages: { ...moved.languages, [language]: own },
    seo: { ...draft.seo, [language]: earlier.seo[language] ?? {} },
  };
}
