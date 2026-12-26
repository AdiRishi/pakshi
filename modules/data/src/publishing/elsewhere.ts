import {
  blockLabelOf,
  divideWords,
  type FieldDefinition,
  fieldIn,
  fieldsIn,
  hasOwnWords,
  idsWithin,
  labelOf,
  type SiteDefinition,
  valueIn,
  wordsKeyOf,
} from "@repo/definition";
import {
  itemLabel,
  itemsIn,
  keyOf,
  problemsIn,
  refuseProblems,
  Stored,
  type StoredValue,
  textOf,
} from "@repo/fields";
import { Call, Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { fieldsOf, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { forStaff } from "../texts/staff/index.ts";
import type { WordsElsewhere } from "./changed.ts";
import type { Draft, EntryName } from "./draft.ts";
import { valuesIn } from "./values-in.ts";

/** An item that a page in another language can't show yet. */
interface LeftOut {
  /** Where it is, such as "sections.2". */
  readonly path: string;
  /** The same for people, such as "Sections, 2". */
  readonly label: string;
  /** What it says in the language that goes online. */
  readonly title: string;
}

interface Going extends EntryName {
  readonly draft: Draft;
  /** What visitors get in the languages that go online now. */
  readonly values: ReadonlyMap<string, Stored>;
}

/** The values with parts that all languages share, while each has words of its own in them. */
const partedIn = ({ definition }: Collection) =>
  Object.entries(fieldsOf(definition)).filter(([, field]) => hasOwnWords(field));

/** What an item is called, by the first text in it. */
const titleOf = (field: FieldDefinition, value: StoredValue, id: string) => {
  const item = itemsIn(field, value).find((one) => one.id === id);
  const texts = Object.entries(item?.fields ?? {}).flatMap(([name, one]) =>
    one.kind === "text" ? [textOf(item?.values[keyOf(name, one)] ?? null).trim()] : [],
  );
  const type = field.kind === "blocks" ? textOf(item?.values["type"] ?? null) : "";
  return texts.find(Boolean) ?? (field.kind === "blocks" ? blockLabelOf(field, type) : "");
};

interface Shown {
  readonly shown: StoredValue;
  readonly left: readonly LeftOut[];
  /** What the items are called there that go from the page, because somebody took them out. */
  readonly gone: readonly string[];
  /** The lists that a page needs, and that have too little to show there now. */
  readonly emptied: readonly Place[];
}

interface Place {
  readonly path: string;
  readonly label: string;
}

interface Sides {
  /** What the draft says, with the words that this language has online. */
  readonly next: StoredValue;
  /** What visitors see in this language now. */
  readonly now: StoredValue;
  /** What they get in a language that goes online. */
  readonly inOther: StoredValue;
}

/** Whether a list has fewer items than a page needs. */
const hasTooFew = (field: FieldDefinition, value: StoredValue) =>
  problemsIn({ list: field }, { [keyOf("list", field)]: value }).some(
    ({ path }) => path === "list",
  );

/**
 * What a language shows that is online already, when others publish what all of them share. Its own
 * words stay as visitors see them now. An item that is new to it waits until its words are
 * published, because a page never gets an item without a text that it needs.
 */
function showIn(field: FieldDefinition, { next, now, inOther }: Sides, place: Place): Shown {
  const left: LeftOut[] = [];
  const known = itemsIn(field, now);
  const stays = new Set(itemsIn(field, next).map(({ id }) => id));
  const gone = known
    .filter(({ id }) => !stays.has(id))
    .map(({ id }) => titleOf(field, now, id) || place.label);
  if (next === null) return { shown: null, left, gone, emptied: [] };
  const emptied: Place[] = [];
  const others = itemsIn(field, inOther);
  const items = itemsIn(field, next).flatMap(({ id, fields, values }, index): Stored[] => {
    const isOne = field.kind === "group";
    const path = isOne ? place.path : `${place.path}.${index + 1}`;
    const type = textOf(values["type"] ?? null);
    const label = isOne ? place.label : `${place.label}, ${itemLabel(field, index, type)}`;
    const before = known.find((one) => one.id === id);
    const other = others.find((one) => one.id === id);
    const inside = Object.entries(fields).flatMap(([name, one]) => {
      if (!hasOwnWords(one)) return [];
      const key = keyOf(name, one);
      const sides = {
        next: values[key] ?? null,
        now: before?.values[key] ?? null,
        inOther: other?.values[key] ?? null,
      };
      const here = { path: `${path}.${name}`, label: `${label}, ${labelOf(name, one)}` };
      return [{ key, ...showIn(one, sides, here) }];
    });
    const item = { ...values, ...Object.fromEntries(inside.map(({ key, shown }) => [key, shown])) };
    if (before || !problemsIn(fields, item).length) {
      left.push(...inside.flatMap((one) => one.left));
      gone.push(...inside.flatMap((one) => one.gone));
      emptied.push(...inside.flatMap((one) => one.emptied));
      return [item];
    }
    left.push({ path, label, title: titleOf(field, inOther, id) });
    return [];
  });
  if (field.kind !== "group") {
    if (hasTooFew(field, items) && !hasTooFew(field, now)) emptied.push(place);
    return { shown: items, left, gone, emptied };
  }
  return { shown: items.length ? items : null, left, gone, emptied };
}

/** Another language of an entry, with what changes there. */
export interface Elsewhere {
  readonly language: string;
  readonly values: Stored;
  readonly left: readonly LeftOut[];
  readonly gone: readonly string[];
  readonly words: WordsElsewhere;
}

const readPages = rowsOf(
  Schema.Struct({ language: Schema.String, more: Schema.fromJsonString(Stored) }),
);

/**
 * What changes in the languages that aren't published now. It is refused if a list that a page needs
 * would be empty in one of them.
 */
export const changesElsewhere = Effect.fnUntraced(function* (
  collection: Collection,
  { id, draft, values }: Going,
) {
  const parted = partedIn(collection);
  const [inOther] = values.values();
  if (!parted.length || !inOther) return [];
  const { sql } = yield* Database;
  const { languages } = (yield* Call).release.definition;
  const rows = yield* readPages(
    sql.unsafe(
      `SELECT language, more FROM ${identifier(collection.table)}
      WHERE id = ? AND language IN (SELECT value FROM json_each(?))`,
      // A language that the site has dropped stays as it was. Nobody can write in it any more.
      [id, JSON.stringify(languages.filter((language) => !values.has(language)))],
    ),
  );
  return yield* Effect.forEach(
    rows,
    Effect.fnUntraced(function* ({ language, more: live }) {
      const left: LeftOut[] = [];
      const gone: string[] = [];
      const changed: [string, StoredValue][] = [];
      const wordsBefore: [string, StoredValue][] = [];
      const wordsAfter: [string, StoredValue][] = [];
      for (const [name, one] of parted) {
        const [key, field] = [keyOf(name, one), fieldIn(one, language)];
        const now = live[key] ?? null;
        const wordsKey = wordsKeyOf(key);
        const own = { [wordsKey]: divideWords(field, now, keyOf).own };
        const shared = { [key]: divideWords(field, inOther[key] ?? null, keyOf).shared };
        const next = valueIn(field, key, { shared, own }, keyOf) ?? null;
        const there = showIn(
          field,
          { next, now, inOther: inOther[key] ?? null },
          { path: name, label: labelOf(name, field) },
        );
        const [empty] = there.emptied;
        if (empty) return yield* refuseEmpty(collection, draft, { language, languages, ...empty });
        left.push(...there.left);
        gone.push(...there.gone);
        changed.push([key, there.shown]);
        wordsBefore.push([wordsKey, own[wordsKey] ?? null]);
        wordsAfter.push([wordsKey, divideWords(field, there.shown, keyOf).own]);
      }
      const change: Elsewhere = {
        language,
        values: Object.fromEntries(changed),
        left,
        gone,
        words: {
          before: Object.fromEntries(wordsBefore),
          after: Object.fromEntries(wordsAfter),
        },
      };
      return change;
    }),
  );
});

/** The words that a draft still needs in one language, for the parts that all languages share. */
const missingWords = (
  collection: Collection,
  draft: Draft,
  language: string,
  languages: SiteDefinition["languages"],
) =>
  problemsIn(
    fieldsIn(fieldsOf(collection.definition), language),
    valuesIn(collection, draft, language, languages),
  ).filter(({ isOwn }) => isOwn);

interface Emptied extends Place {
  readonly language: string;
  readonly languages: SiteDefinition["languages"];
}

const refuseEmpty = Effect.fnUntraced(function* (
  collection: Collection,
  draft: Draft,
  { language, languages, path, label }: Emptied,
) {
  const missing = missingWords(collection, draft, language, languages).filter((one) =>
    one.path.startsWith(`${path}.`),
  );
  yield* refuseProblems(
    collection.name,
    missing.map((problem) => ({ ...problem, language })),
  );
  return yield* new Refusal({
    code: "invalid",
    message: `${collection.name}.${path} would have too little to show in ${language}. Publish ${language} too.`,
    says: forStaff.said("elsewhere.empty", {
      field: label,
      languages: { languages: [language] },
    }),
    collection: collection.name,
    fields: path.split(".", 1),
  });
});

/** Says which items the pages in other languages leave out, and what is missing for them. */
export const sayLeftOut = (
  collection: Collection,
  draft: Draft,
  elsewhere: readonly Elsewhere[],
  languages: SiteDefinition["languages"],
) =>
  elsewhere.flatMap(({ language, left, gone }) => {
    const missing = missingWords(collection, draft, language, languages);
    const inLanguage = { languages: [language] };
    return [
      ...gone.map((item) => forStaff.said("elsewhere.gone", { item, languages: inLanguage })),
      ...left.map(({ path, label, title }) => {
        const item = title || label;
        const names = missing
          .filter((one) => one.path.startsWith(`${path}.`))
          .map(({ name }) => name);
        const fields = Arr.dedupe(names).join(", ");
        return fields
          ? forStaff.said("elsewhere.missing", { item, languages: inLanguage, fields })
          : forStaff.said("elsewhere.waits", { item, languages: inLanguage });
      }),
    ];
  });

/**
 * The items that each of these languages leaves out of its page now, by their ID. A copy of what is
 * online leaves out the same.
 */
export const leftOutNow = Effect.fnUntraced(function* (
  collection: Collection,
  id: string,
  { shared }: Draft,
  languages: readonly string[],
) {
  const { sql } = yield* Database;
  const parted = partedIn(collection);
  if (!parted.length) return new Map<string, ReadonlySet<string>>();
  const rows = yield* readPages(
    sql.unsafe(
      `SELECT language, more FROM ${identifier(collection.table)}
      WHERE id = ? AND language IN (SELECT value FROM json_each(?))`,
      [id, JSON.stringify(languages)],
    ),
  );
  const idsIn = (values: Stored) =>
    parted.flatMap(([name, field]) => idsWithin(field, values[keyOf(name, field)], keyOf));
  const all = idsIn(shared);
  return new Map(
    rows.map(({ language, more }): [string, ReadonlySet<string>] => {
      const there = new Set(idsIn(more));
      return [language, new Set(all.filter((one) => !there.has(one)))];
    }),
  );
});
