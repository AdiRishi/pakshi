import { isTranslated, type Fields } from "@repo/definition";
import { keyOf, type Stored, textOf, toSlug } from "@repo/fields";
import { Call, Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { fieldsOf, type Collection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import type { Part } from "../writing/parts.ts";

/**
 * An address that an entry gets when it is published. One for all languages takes the slug in each
 * of them, so two entries can't have the same one when a slug gets languages of its own.
 */
export interface Address {
  readonly entry: string;
  readonly field: string;
  /** What the slug is kept under, also after somebody renamed the field. */
  readonly key: string;
  /** Empty for a slug that all languages share. */
  readonly language: string;
  readonly slug: string;
}
const readSaved = rowsOf(
  Schema.Struct({
    entry: Schema.String,
    key: Schema.String,
    language: Schema.String,
    slug: Schema.String,
  }),
);
export interface ChosenAddress extends Address {
  /** Pakshi made it, so it can make another if somebody else has just taken this one. */
  readonly isMade: boolean;
  /** The address until now, for a page that others can be below. */
  readonly was?: string | undefined;
  /** Why the page can't go below the one that has the ID `above`. */
  readonly wrong?: { readonly why: "itself" | "none"; readonly above: string };
}

export interface ToAddress {
  readonly id: string;
  readonly values: ReadonlyMap<string, Stored>;
}

/** Only the last part of an address is the page's own, as in "about/team". */
const ownPart = (slug: string) => slug.slice(slug.lastIndexOf("/") + 1);
const isWithin = (slug: string, above: string) => slug === above || slug.startsWith(`${above}/`);

const canBothHave = (one: Pick<Address, "language">, other: Pick<Address, "language">) =>
  one.language !== other.language && one.language !== "" && other.language !== "";

/** The entries in groups, so that a page comes after the one that it goes below. */
function parentsFirst(slugs: ReturnType<typeof slugFields>, entries: readonly ToAddress[]) {
  const unders = slugs.flatMap(({ under }) => under ?? []);
  if (!unders.length) return [entries];
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const depthOf = (entry: ToAddress, passed: readonly string[]): number => {
    const above = [...entry.values.values()]
      .flatMap((stored) => unders.map((under) => byId.get(textOf(stored[under]))))
      .filter((one) => one !== undefined && !passed.includes(one.id));
    return Math.max(0, ...above.map((one) => (one ? depthOf(one, [...passed, one.id]) + 1 : 0)));
  };
  return [...Map.groupBy(entries, (entry) => depthOf(entry, [entry.id]))]
    .toSorted(([one], [other]) => one - other)
    .map(([, group]) => group);
}

/**
 * Chooses the slugs of some entries: what staff wrote, or else the address that it has, because that
 * stays when the title changes, or else one from the title. The slug of a page below another one
 * begins with that of the other.
 */
export const chooseAddresses = Effect.fnUntraced(function* (
  collection: Collection,
  entries: readonly ToAddress[],
) {
  const slugs = slugFields(fieldsOf(collection.definition));
  let chosen: readonly ChosenAddress[] = [];
  if (!slugs.length) return chosen;
  for (const group of parentsFirst(slugs, entries))
    chosen = [...chosen, ...(yield* chooseNext(collection, slugs, group, chosen))];
  return chosen;
});

const chooseNext = Effect.fnUntraced(function* (
  { name }: Collection,
  slugs: ReturnType<typeof slugFields>,
  entries: readonly ToAddress[],
  before: readonly ChosenAddress[],
) {
  const { sql } = yield* Database;
  const [first] = (yield* Call).release.definition.languages;
  const above = entries.flatMap(({ values }) =>
    [...values.values()].flatMap((stored) =>
      slugs.flatMap(({ under }) => (under === undefined ? [] : textOf(stored[under]))),
    ),
  );
  const ids = JSON.stringify([...new Set([...entries.map(({ id }) => id), ...above])]);
  const saved = Map.groupBy(
    [
      ...before,
      ...(yield* readSaved(sql`SELECT entry, key, language, slug FROM pakshi_addresses
        WHERE collection = ${name} AND entry IN (SELECT value FROM json_each(${ids}))
        ORDER BY since DESC`)),
    ],
    ({ entry }) => entry,
  );

  const wanted = entries.flatMap(({ id: entry, values }) =>
    slugs.flatMap(({ field, key, from, under, translated }) =>
      [...values].slice(0, translated ? undefined : 1).map(([language, stored]) => {
        const slugOf = (id: string) => {
          // It may be from before the slug had languages of its own, or from when it still had them.
          const known = saved.get(id)?.filter((one) => one.key === key) ?? [];
          const own = known.find(
            ({ language: one }) => one === "" || one === (translated ? language : first),
          );
          return (own ?? (translated ? undefined : known[0]))?.slug;
        };
        const was = slugOf(entry);
        const parent = under === undefined ? "" : textOf(stored[under]);
        const parentSlug = parent ? slugOf(parent) : undefined;
        const isItself =
          parent === entry ||
          (was !== undefined && parentSlug !== undefined && isWithin(parentSlug, was));
        const why = isItself ? "itself" : "none";
        const place = (part: string) => (parentSlug === undefined ? part : `${parentSlug}/${part}`);
        const written = stored[key];
        const part =
          written !== null && written !== undefined
            ? textOf(written)
            : was !== undefined && under !== undefined
              ? ownPart(was)
              : was;
        return {
          entry,
          field,
          key,
          language: translated ? language : "",
          slug: part === undefined ? undefined : place(part),
          base: place(toSlug(textOf(stored[from])) || entry),
          ...(under !== undefined && { was }),
          ...(parent && (isItself || parentSlug === undefined)
            ? { wrong: { why, above: parent } as const }
            : undefined),
        };
      }),
    ),
  );
  const toMake = wanted.flatMap(({ slug, key, base }) =>
    slug === undefined ? [{ key, base }] : [],
  );
  const taken = toMake.length
    ? yield* readSaved(sql`SELECT DISTINCT a.entry, a.key, a.language, a.slug
        FROM json_each(${JSON.stringify(toMake)}) w CROSS JOIN pakshi_addresses a
        ON a.collection = ${name} AND a.key = w.value ->> 'key'
          AND a.slug >= w.value ->> 'base' AND a.slug < (w.value ->> 'base') || '.'`)
    : [];

  const known = wanted.flatMap(({ entry, key, language, slug }) =>
    slug === undefined ? [] : [{ entry, key, language, slug }],
  );
  const chosen: ChosenAddress[] = [];
  for (const { base, slug: own, ...address } of wanted) {
    const others = new Set(
      [...before, ...taken, ...known, ...chosen]
        .filter((other) => other.entry !== address.entry && other.key === address.key)
        .filter((other) => !canBothHave(other, address))
        .map(({ slug }) => slug),
    );
    let slug = own ?? base;
    if (own === undefined)
      for (let number = 2; others.has(slug); number += 1) slug = `${base}-${number}`;
    chosen.push({ ...address, slug, isMade: own === undefined });
  }
  return chosen;
});

/**
 * An entry with the languages in which it is online as well. All of them share the page above, so if
 * one goes below another page, the others go along, and nothing else of theirs changes.
 */
export function withOthersOnline(
  { definition }: Collection,
  { id, values }: ToAddress,
  online: readonly string[],
): ToAddress {
  const [first] = values.values();
  const unders = slugFields(fieldsOf(definition)).flatMap(({ under, translated }) =>
    under !== undefined && translated ? [under] : [],
  );
  if (!first || !unders.length) return { id, values };
  const place = Object.fromEntries(unders.map((under) => [under, first[under] ?? null]));
  const others = online.filter((language) => !values.has(language));
  return { id, values: new Map([...values, ...others.map((one) => [one, place] as const)]) };
}

const slugFields = (fields: Fields) =>
  Object.entries(fields).flatMap(([field, options]) => {
    if (options.kind !== "slug") return [];
    const source = fields[options.from];
    const from = source ? keyOf(options.from, source) : "";
    const above = options.under === undefined ? undefined : fields[options.under];
    const under = above && options.under !== undefined ? keyOf(options.under, above) : undefined;
    return [{ field, key: keyOf(field, options), from, under, translated: isTranslated(options) }];
  });

/** The values of an entry in one language with the slugs that it gets. */
export function withSlugs(
  entry: string,
  values: Stored,
  language: string,
  addresses: readonly Address[],
): Stored {
  const slugs = addresses
    .filter((address) => address.entry === entry)
    .filter((address) => address.language === "" || address.language === language)
    .map(({ key, slug }) => [key, slug] as const);
  return { ...values, ...Object.fromEntries(slugs) };
}

/** Gives the addresses to their entries. The ones that those had before go on leading to them. */
export const takeAddresses = Effect.fnUntraced(function* (
  { name }: Collection,
  addresses: readonly Address[],
  now: number,
) {
  const { sql } = yield* Database;
  return addresses.flatMap(({ entry, field, key, language, slug }): readonly Part[] => [
    sql`INSERT INTO pakshi_addresses (collection, key, language, slug, entry, since)
      SELECT ${name}, ${key}, ${language}, ${slug}, ${entry}, max(${now}, coalesce(max(since) + 1, 0))
      FROM pakshi_addresses WHERE collection = ${name} AND entry = ${entry}
      ON CONFLICT DO UPDATE SET since = excluded.since WHERE entry = excluded.entry`,
    {
      refusal: new Refusal({
        code: "duplicate",
        message: `Another entry of ${name} has the address "${slug}", or had it before.`,
        fix: `Choose another ${field}.`,
        says: forStaff.said("address.taken", { slug }),
        collection: name,
        fields: [field],
      }),
      broken: sql`SELECT 1 FROM pakshi_addresses WHERE collection = ${name} AND key = ${key}
          AND (language IN ('', ${language}) OR ${language} = '') AND slug = ${slug}
          AND entry <> ${entry}`,
    },
  ]);
});
