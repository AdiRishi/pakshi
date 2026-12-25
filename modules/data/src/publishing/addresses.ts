import { isTranslated, type Fields } from "@repo/definition";
import { keyOf, type Stored, textOf, toSlug } from "@repo/fields";
import { Call, Database, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { refuseIf } from "../refusals.ts";
import { fieldsOf, type Collection } from "../schema/layout.ts";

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
type SavedAddress = Omit<Address, "field">;
interface ChosenAddress extends Address {
  /** Pakshi made it, so it can make another if somebody else has just taken this one. */
  readonly isMade: boolean;
}

const canBothHave = (one: Pick<Address, "language">, other: Pick<Address, "language">) =>
  one.language !== other.language && one.language !== "" && other.language !== "";

/**
 * Chooses the slugs of some entries: what staff wrote, or else the address that it has, because that
 * stays when the title changes, or else one from the title.
 */
export const chooseAddresses = Effect.fnUntraced(function* (
  collection: Collection,
  entries: readonly { readonly id: string; readonly values: ReadonlyMap<string, Stored> }[],
) {
  const { sql } = yield* Database;
  const { name } = collection;
  const [first] = (yield* Call).release.definition.languages;
  const slugs = slugFields(fieldsOf(collection.definition));
  if (!slugs.length) return [];
  const own = Map.groupBy(
    yield* sql<SavedAddress>`SELECT entry, key, language, slug FROM pakshi_addresses
      WHERE collection = ${name}
        AND entry IN (SELECT value FROM json_each(${JSON.stringify(entries.map(({ id }) => id))}))
      ORDER BY since DESC`,
    ({ entry }) => entry,
  );

  const wanted = entries.flatMap(({ id: entry, values }) =>
    slugs.flatMap(({ field, key, from, translated }) =>
      [...values].slice(0, translated ? undefined : 1).map(([language, stored]) => {
        const written = stored[key];
        // It may be from before the slug had languages of its own, or from when it still had them.
        const known = own.get(entry)?.filter((one) => one.key === key) ?? [];
        const kept =
          known.find(
            ({ language: one }) => one === "" || one === (translated ? language : first),
          ) ?? (translated ? undefined : known[0]);
        return {
          entry,
          field,
          key,
          language: translated ? language : "",
          slug: written !== null && written !== undefined ? textOf(written) : kept?.slug,
          base: toSlug(textOf(stored[from])) || entry,
        };
      }),
    ),
  );
  const toMake = wanted.flatMap(({ slug, key, base }) =>
    slug === undefined ? [{ key, base }] : [],
  );
  const taken = toMake.length
    ? yield* sql<SavedAddress>`SELECT DISTINCT a.entry, a.key, a.language, a.slug
        FROM json_each(${JSON.stringify(toMake)}) w CROSS JOIN pakshi_addresses a
        ON a.collection = ${name} AND a.key = w.value ->> 'key'
          AND a.slug >= w.value ->> 'base' AND a.slug < (w.value ->> 'base') || '.'`
    : [];

  const known = wanted.flatMap(({ entry, key, language, slug }) =>
    slug === undefined ? [] : [{ entry, key, language, slug }],
  );
  const chosen: ChosenAddress[] = [];
  for (const { base, slug: own, ...address } of wanted) {
    const others = new Set(
      [...taken, ...known, ...chosen]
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

const slugFields = (fields: Fields) =>
  Object.entries(fields).flatMap(([field, options]) => {
    if (options.kind !== "slug") return [];
    const source = fields[options.from];
    const from = source ? keyOf(options.from, source) : "";
    return [{ field, key: keyOf(field, options), from, translated: isTranslated(options) }];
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
  const refuse = yield* refuseIf;
  return addresses.flatMap(
    ({ entry, field, key, language, slug }): readonly Statement<object>[] => [
      sql`INSERT INTO pakshi_addresses (collection, key, language, slug, entry, since)
      SELECT ${name}, ${key}, ${language}, ${slug}, ${entry}, max(${now}, coalesce(max(since) + 1, 0))
      FROM pakshi_addresses WHERE collection = ${name} AND entry = ${entry}
      ON CONFLICT DO UPDATE SET since = excluded.since WHERE entry = excluded.entry`,
      refuse(
        new Refusal({
          code: "duplicate",
          message: `Another entry of ${name} has the address "${slug}", or had it before.`,
          fix: `Choose another ${field}.`,
          words: {
            en: `Another page has the address "${slug}", or had it before. Choose another one.`,
            fr: `Une autre page a l'adresse « ${slug} », ou l'a eue avant. Choisissez-en une autre.`,
          },
          collection: name,
          fields: [field],
        }),
        `SELECT 1 FROM pakshi_addresses
        WHERE collection = ? AND key = ? AND (language IN ('', ?) OR ? = '') AND slug = ?
          AND entry <> ?`,
        [name, key, language, language, slug, entry],
      ),
    ],
  );
});
