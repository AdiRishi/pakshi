import { Accounts } from "@repo/accounts";
import {
  permissionOn,
  type FieldDefinition,
  type SiteDefinition,
  isOptional,
} from "@repo/definition";
import { localeFor, type Clock } from "@repo/definition/time";
import { asText, holdsMany, textOf, type Stored, type StoredValue } from "@repo/fields";
import { Call, Database, isOneOf, mayDo, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { valueOf } from "../conditions/sql.ts";
import { draftsOf, type WhichDrafts } from "../publishing/summary.ts";
import { linkedSelection, type Condition } from "../reading/scope.ts";
import type { ShownCollections } from "../schema/collections.ts";
import {
  columnTypeOf,
  describingFields,
  isContent,
  type ShownCollection,
  type StoredField,
} from "../schema/layout.ts";
import { literal } from "../schema/text.ts";
import { isThere } from "../writing/steps.ts";
import { people, type Reference } from "./references.ts";

/** What names an entry. */
interface Title {
  readonly own: StoredField;
  /** For a reference: what it points at, and what names that. */
  readonly of?: { readonly collection: ShownCollection; readonly title: Title };
}

/**
 * What names an entry best: its first short text that everybody has to fill in, or else the first
 * entry that it has to point at, or else its first short text, or else whatever comes first.
 * `passed` are the collections on the way here, because two can point at each other.
 */
export function titleOf(
  collections: ShownCollections,
  collection: ShownCollection,
  passed: readonly string[] = [],
): Title | undefined {
  const single = describingFields(collection).filter(({ field }) => !holdsMany(field));
  const texts = single.filter(({ field }) => field.kind === "text" && !field.multiline);
  const plain = texts.filter(({ field }) => field.kind === "text" && !field.format);
  const required = [...plain, ...texts].find(({ field }) => !isOptional(field));
  if (required) return { own: required };

  const onTheWay = [...passed, collection.name];
  for (const own of single) {
    const { field } = own;
    if (field.kind !== "reference" || isOptional(field) || onTheWay.includes(field.to)) continue;
    const to = collections.get(field.to);
    const title = to && titleOf(collections, to, onTheWay);
    if (title) return { own, of: { collection: to, title } };
  }

  const known = single.find(
    ({ field }) =>
      // Some of the staff may not see amounts, and everybody reads a title.
      columnTypeOf(field) !== null &&
      !["reference", "account", "privateLink", "slug", "boolean", "money"].includes(field.kind),
  );
  const own = plain[0] ?? texts[0] ?? known;
  return own && { own };
}

export function inheritsScopedTitle(collections: ShownCollections, collection: ShownCollection) {
  let source = titleOf(collections, collection)?.of;
  while (source && !source.collection.staffScope) source = source.title.of;
  return source !== undefined;
}

/**
 * Selects what `titleReader` reads. `alias` is a row of the collection, and `language` is the one in
 * which to read content that it points at.
 */
export const titleColumn = Effect.fnUntraced(function* (
  collections: ShownCollections,
  collection: ShownCollection,
  alias: string,
  language: string,
  folded = false,
) {
  const title = titleOf(collections, collection);
  return title
    ? selectTitle(title, collection, alias, language, folded, yield* Call)
    : { text: "NULL", values: [] };
});

function selectTitle(
  { own, of }: Title,
  collection: ShownCollection,
  alias: string,
  language: string,
  folded: boolean,
  call: Call["Service"],
): Condition {
  const asFolded = folded && !of && columnTypeOf(own.field) === "TEXT";
  const here = valueOf(collection, own.name, alias, asFolded);
  const value = collection.isDrafts
    ? // Staff still know it by its name in another language.
      `coalesce(${here}, (SELECT value ->> ${literal(`$."${own.key}"`)} AS title
        FROM json_each(${alias}.${asFolded ? "folded_anywhere" : "anywhere"}) WHERE title IS NOT NULL LIMIT 1))`
    : here;
  if (!of) return { text: value, values: [] };
  // A deleted booking still has the name of the class that was deleted with it.
  const target = titleSource(of.collection, language, "all");
  const next = `${alias}_of`;
  const title = selectTitle(of.title, target, next, language, folded, call);
  const access = linkedSelection(target, next, call);
  return {
    text: `(SELECT ${title.text} FROM ${target.source} ${next}
      WHERE ${next}.id = ${value} AND ${access.text})`,
    values: [...title.values, ...access.values],
  };
}

/** How a member of staff reads a title that is a date. */
export const clockOf = (language: string, { languages, timeZone }: SiteDefinition): Clock => ({
  locale: localeFor(language, languages),
  timeZone,
});

/** The same for whoever asks. Without a member of staff, it is the main language of the site. */
export const readersClock = Effect.map(Call, ({ staff, release: { definition } }) =>
  clockOf(staff?.language ?? definition.languages[0], definition),
);

/** Gives a function that turns a value of that column into words. */
export function titleReader(
  collections: ShownCollections,
  collection: ShownCollection,
  clock: Clock,
) {
  const title = titleOf(collections, collection);
  const field = title && wordsOf(title);
  return (value: StoredValue | undefined) =>
    field ? asText(field, value ?? null, { ...clock, nameOf: () => undefined }) : "";
}
const wordsOf = ({ own, of }: Title): FieldDefinition => (of ? wordsOf(of.title) : own.field);

/**
 * The same for values that aren't in the database, such as those of drafts, in their order. It asks
 * once for the titles of all that they point at.
 */
export const titlesOfValues = Effect.fnUntraced(function* (
  collections: ShownCollections,
  entries: readonly ({ readonly name: string; readonly values: Stored } | undefined)[],
  language: string,
  clock: Clock,
) {
  const all = entries.map((entry) => {
    const collection = entry && collections.get(entry.name);
    const title = collection && titleOf(collections, collection);
    if (!title) return "";
    const value = entry.values[title.own.key];
    return title.of
      ? { to: title.of.collection.name, id: textOf(value) }
      : titleReader(collections, collection, clock)(value);
  });
  const references = all.flatMap((one) => (Predicate.isString(one) ? [] : [one]));
  const found = yield* titlesOf(collections, references, language, clock);
  return all.map((one) =>
    Predicate.isString(one)
      ? one
      : (found.find(({ collection, id }) => collection === one.to && id === one.id)?.title ?? ""),
  );
});
export const titleOfValues = (
  collections: ShownCollections,
  name: string,
  values: Stored,
  language: string,
  clock: Clock,
) =>
  Effect.map(
    titlesOfValues(collections, [{ name, values }], language, clock),
    ([title = ""]) => title,
  );

/**
 * What to read titles from: the drafts of content, because staff know an entry by those. One of
 * `seenIn` stays as visitors see it.
 */
export const titleSource = (collection: ShownCollection, language: string, which?: WhichDrafts) =>
  isContent(collection.definition) && collection.readIn === undefined
    ? draftsOf(collection, language, which)
    : collection;

/** Rows with the `titleColumn` of a collection, as `titleReader` takes it. */
export const readTitles = rowsOf(
  Schema.Struct({
    id: Schema.String,
    title: Schema.NullOr(Schema.Union([Schema.String, Schema.Finite])),
  }),
);

/**
 * The titles of what some references point at, for whoever asks or for another `reader`. Something
 * that was deleted has none.
 */
export const titlesOf = Effect.fnUntraced(function* (
  collections: ShownCollections,
  references: readonly Reference[],
  language: string,
  reader?: Clock,
) {
  const { sql } = yield* Database;
  const clock = reader ?? (yield* readersClock);
  const found = yield* Effect.forEach(
    Map.groupBy(references, ({ to }) => to),
    Effect.fnUntraced(function* ([to, all]) {
      const collection = collections.get(to);
      if (!collection) return [];
      const source = titleSource(collection, language);
      const ids = [...new Set(all.map(({ id }) => id))];
      const column = yield* titleColumn(collections, source, "e", language);
      const title = sql.unsafe(column.text, column.values);
      const access = linkedSelection(collection, "e", yield* Call);
      const rows = yield* readTitles(sql`SELECT e.id, ${title} AS title
        FROM ${sql.literal(source.source)} e
        WHERE ${isOneOf(sql, "e.id", ids)} AND ${sql.literal(isThere(collection, "e"))} AND ${sql.unsafe(access.text, access.values)}`);
      const read = titleReader(collections, collection, clock);
      return rows.map((row) => ({ collection: to, id: row.id, title: read(row.title) }));
    }),
  );
  return found.flat();
});

/** Gives a function that names what a field points at. Entries of two collections can have one ID. */
export function nameReader(
  titles: Effect.Success<ReturnType<typeof titlesOf>>,
  files: Iterable<readonly [id: string, name: string]>,
) {
  const entries = new Map(
    titles.map(({ collection, id, title }) => [`${collection}/${id}`, title]),
  );
  const others = new Map([...titles.map(({ id, title }) => [id, title] as const), ...files]);
  return (id: string, collection?: string) =>
    collection === undefined ? others.get(id) : entries.get(`${collection}/${id}`);
}

/**
 * The same with the names of the people that a field names, for an answer to Studio. Of what links
 * lead to, it names only the pages among which this person could choose.
 */
export const titlesAndNames = Effect.fnUntraced(function* (
  collections: ShownCollections,
  references: readonly Reference[],
  language: string,
) {
  const { staff } = yield* Call;
  const isPage = (name: string) =>
    collections.get(name)?.definition.path !== undefined &&
    mayDo(staff, permissionOn(name, "read"));
  const allowed = references.filter(({ to, isLink }) => !isLink || isPage(to));
  const named = [...new Set(allowed.flatMap(({ to, id }) => (to === people ? [id] : [])))];
  const names = yield* (yield* Accounts).titles(named);
  return [
    ...(yield* titlesOf(collections, allowed, language)),
    ...[...names].map(([id, title]) => ({ collection: people, id, title })),
  ];
});
