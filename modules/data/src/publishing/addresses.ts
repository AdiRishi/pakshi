import type { Fields } from "@repo/definition";
import { keyOf, type Stored, textOf, toSlug } from "@repo/fields";
import { Call, Database, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { refuseIf } from "../refusals.ts";
import { fieldsOf, type Collection } from "../schema/layout.ts";
import { isTranslated } from "./values-in.ts";

/**
 * An address that an entry gets when it is published. One for all languages takes the slug in each
 * of them, so two entries can't have the same one when a slug gets languages of its own.
 */
interface Address {
  readonly field: string;
  /** Empty for a slug that all languages share. */
  readonly language: string;
  readonly slug: string;
  /** Pakshi made it, so it can make another if somebody else has just taken this one. */
  readonly isMade: boolean;
}

/**
 * Chooses the slugs of an entry: what staff wrote, or else the address that it has, because that
 * stays when the title changes, or else one from the title.
 */
export const chooseAddresses = Effect.fnUntraced(function* (
  collection: Collection,
  id: string,
  values: ReadonlyMap<string, Stored>,
) {
  const { sql } = yield* Database;
  const { name } = collection;
  const [first] = (yield* Call).release.definition.languages;
  const slugs = slugFields(fieldsOf(collection.definition));
  if (!slugs.length) return [];
  const own = yield* sql<{ field: string; language: string; slug: string }>`
    SELECT field, language, slug FROM pakshi_addresses
    WHERE collection = ${name} AND entry = ${id} ORDER BY since DESC`;

  const chosen: Address[] = [];
  for (const { field, key, from, translated } of slugs) {
    for (const [index, [language, stored]] of [...values].entries()) {
      if (!translated && index > 0) continue;
      const inLanguage = translated ? language : "";
      const add = (slug: string, isMade: boolean) =>
        chosen.push({ field, language: inLanguage, slug, isMade });
      const written = stored[key];
      if (written !== null && written !== undefined) {
        add(textOf(written), false);
        continue;
      }
      // It may be from before the slug had languages of its own, or from when it still had them.
      const known = own.filter((one) => one.field === field);
      const kept =
        known.find((one) => one.language === "" || one.language === (inLanguage || first)) ??
        (translated ? undefined : known[0]);
      if (kept) {
        add(kept.slug, false);
        continue;
      }
      const base = toSlug(textOf(stored[from])) || id;
      const taken = yield* sql<{ slug: string }>`SELECT slug FROM pakshi_addresses
        WHERE collection = ${name} AND field = ${field} AND (language IN ('', ${inLanguage}) OR ${inLanguage} = '')
          AND entry <> ${id} AND slug >= ${base} AND slug < ${`${base}.`}`;
      const others = new Set(taken.map(({ slug }) => slug));
      let slug = base;
      for (let number = 2; others.has(slug); number += 1) slug = `${base}-${number}`;
      add(slug, true);
    }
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

/** The values of one language with the slugs that it gets. */
export function withSlugs(
  { fields }: Collection,
  values: Stored,
  language: string,
  addresses: readonly Address[],
): Stored {
  const slugs = addresses
    .filter((address) => address.language === "" || address.language === language)
    .flatMap(({ field, slug }) => {
      const key = fields.get(field)?.key;
      return key === undefined ? [] : [[key, slug] as const];
    });
  return { ...values, ...Object.fromEntries(slugs) };
}

/** Gives the addresses to the entry. The ones that it had before go on leading to it. */
export const takeAddresses = Effect.fnUntraced(function* (
  { name }: Collection,
  id: string,
  addresses: readonly Address[],
  now: number,
) {
  const { sql } = yield* Database;
  const refuse = yield* refuseIf;
  return addresses.flatMap(({ field, language, slug }): readonly Statement<object>[] => [
    sql`INSERT INTO pakshi_addresses (collection, field, language, slug, entry, since)
      SELECT ${name}, ${field}, ${language}, ${slug}, ${id}, max(${now}, coalesce(max(since) + 1, 0))
      FROM pakshi_addresses WHERE collection = ${name} AND entry = ${id}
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
        WHERE collection = ? AND field = ? AND (language IN ('', ?) OR ? = '') AND slug = ?
          AND entry <> ?`,
      [name, field, language, language, slug, id],
    ),
  ]);
});
