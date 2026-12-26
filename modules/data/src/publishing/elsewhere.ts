import {
  blockLabelOf,
  divideWords,
  type FieldDefinition,
  fieldIn,
  fieldsIn,
  hasOwnWords,
  labelOf,
  type SiteDefinition,
  valueIn,
  wordsKeyOf,
} from "@repo/definition";
import {
  itemsIn,
  keyOf,
  problemsIn,
  refuseProblems,
  type Stored,
  type StoredValue,
  textOf,
} from "@repo/fields";
import { Call, Database, Refusal } from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";

import { parseMore } from "../reading/rows.ts";
import { fieldsOf, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { forStaff } from "../texts/staff/index.ts";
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
}

interface Sides {
  /** What the draft says, with the words that this language has online. */
  readonly next: StoredValue;
  /** What visitors see in this language now. */
  readonly now: StoredValue;
  /** What they get in a language that goes online. */
  readonly inOther: StoredValue;
}

/**
 * What a language shows that is online already, when others publish what all of them share. Its own
 * words stay as visitors see them now. An item that is new to it waits until its words are
 * published, because a page never gets an item without a text that it needs.
 */
function showIn(
  field: FieldDefinition,
  { next, now, inOther }: Sides,
  place: { readonly path: string; readonly label: string },
): Shown {
  if (next === null) return { shown: null, left: [] };
  const left: LeftOut[] = [];
  const known = itemsIn(field, now);
  const others = itemsIn(field, inOther);
  const items = itemsIn(field, next).flatMap(({ id, fields, values }, index): Stored[] => {
    const isOne = field.kind === "group";
    const path = isOne ? place.path : `${place.path}.${index + 1}`;
    const label = isOne ? place.label : `${place.label}, ${index + 1}`;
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
      return [item];
    }
    left.push({ path, label, title: titleOf(field, inOther, id) });
    return [];
  });
  return { shown: field.kind === "group" && !items.length ? null : items, left };
}

/** Another language of an entry, with what changes there. */
export interface Elsewhere {
  readonly language: string;
  readonly values: Stored;
  readonly left: readonly LeftOut[];
}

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
  const rows = yield* sql.unsafe<{ language: string; more: string }>(
    `SELECT language, more FROM ${identifier(collection.table)}
      WHERE id = ? AND language NOT IN (SELECT value FROM json_each(?))`,
    [id, JSON.stringify([...values.keys()])],
  );
  return yield* Effect.forEach(
    rows,
    Effect.fnUntraced(function* ({ language, more }) {
      const live = parseMore(more);
      const left: LeftOut[] = [];
      const changed: [string, StoredValue][] = [];
      for (const [name, one] of parted) {
        const [key, field] = [keyOf(name, one), fieldIn(one, language)];
        const now = live[key] ?? null;
        const own = { [wordsKeyOf(key)]: divideWords(field, now, keyOf).own };
        const shared = { [key]: divideWords(field, inOther[key] ?? null, keyOf).shared };
        const next = valueIn(field, key, { shared, own }, keyOf) ?? null;
        const { shown, left: waiting } = showIn(
          field,
          { next, now, inOther: inOther[key] ?? null },
          { path: name, label: labelOf(name, field) },
        );
        const lacks = (value: StoredValue) =>
          problemsIn({ [name]: field }, { [key]: value }).some(({ path }) => path === name);
        if (lacks(shown) && !lacks(now))
          return yield* refuseEmpty(collection, draft, { language, languages, name });
        left.push(...waiting);
        changed.push([key, shown]);
      }
      const change: Elsewhere = { language, values: Object.fromEntries(changed), left };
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

interface Emptied {
  readonly language: string;
  readonly languages: SiteDefinition["languages"];
  readonly name: string;
}

const refuseEmpty = Effect.fnUntraced(function* (
  collection: Collection,
  draft: Draft,
  { language, languages, name }: Emptied,
) {
  const missing = missingWords(collection, draft, language, languages).filter(({ path }) =>
    path.startsWith(`${name}.`),
  );
  yield* refuseProblems(
    collection.name,
    missing.map((problem) => ({ ...problem, language })),
  );
  const field = fieldsOf(collection.definition)[name];
  return yield* new Refusal({
    code: "invalid",
    message: `${collection.name}.${name} would have nothing to show in ${language}. Publish ${language} too.`,
    says: forStaff.said("elsewhere.empty", {
      field: field ? labelOf(name, field) : name,
      languages: { languages: [language] },
    }),
    collection: collection.name,
    fields: [name],
  });
});

/** Says which items the pages in other languages leave out, and what is missing for them. */
export const sayLeftOut = (
  collection: Collection,
  draft: Draft,
  elsewhere: readonly Elsewhere[],
  languages: SiteDefinition["languages"],
) =>
  elsewhere.flatMap(({ language, left }) => {
    const missing = missingWords(collection, draft, language, languages);
    const inLanguage = { languages: [language] };
    return left.map(({ path, label, title }) => {
      const item = title || label;
      const names = missing
        .filter((one) => one.path.startsWith(`${path}.`))
        .map(({ name }) => name);
      const fields = Arr.dedupe(names).join(", ");
      return fields
        ? forStaff.said("elsewhere.missing", { item, languages: inLanguage, fields })
        : forStaff.said("elsewhere.waits", { item, languages: inLanguage });
    });
  });
