import { notFound, redirect } from "@tanstack/react-router";

import { type Language, otherThan, type TextLanguage } from "./languages";

interface Entry {
  readonly id: string;
  readonly languages: readonly Language[];
}

type Read<T> = (language: Language, ids: readonly string[]) => PromiseLike<readonly T[]>;

/** The edition's own language, or the other one if the entry has no translation. */
export const shownIn = ({ languages }: Pick<Entry, "languages">, edition: Language) =>
  languages.includes(edition) ? edition : otherThan(edition);

/** Lists are read in French, which has every entry. This puts the translation in place of each entry that has one. */
export async function translate<T extends Entry>(
  entries: readonly T[],
  edition: Language,
  read: Read<T>,
): Promise<readonly T[]> {
  const ids = entries.filter(({ languages }) => languages.includes(edition)).map(({ id }) => id);
  if (edition === "fr" || ids.length === 0) return entries;
  const found = await read(edition, ids);
  const translations = new Map(found.map((entry) => [entry.id, entry]));
  return entries.map((entry) => translations.get(entry.id) ?? entry);
}

/** The entries that staff chose, in their order. What isn't published is left out. */
export async function readChosen<T extends Entry>(
  ids: readonly string[],
  edition: Language,
  read: Read<T>,
): Promise<readonly T[]> {
  if (ids.length === 0) return [];
  const found = await read("fr", ids);
  const inFrench = new Map(found.map((entry) => [entry.id, entry]));
  const chosen = ids.map((id) => inFrench.get(id)).filter((entry) => entry !== undefined);
  return translate(chosen, edition, read);
}

/** The entry at an address. The address of a translation, or an old one, leads to the one of this edition. */
export async function openEntry<T extends Entry & { readonly slug: string; readonly url: string }>(
  slug: string,
  edition: Language,
  get: (key: { slug: string } | { id: string }, language: Language) => Promise<T | null>,
): Promise<T> {
  const own = await get({ slug }, edition);
  const other = own ? null : await get({ slug }, otherThan(edition));
  const translation = other?.languages.includes(edition)
    ? await get({ id: other.id }, edition)
    : null;
  const entry = own ?? translation;
  if (entry && entry.slug !== slug) throw redirect({ href: entry.url, statusCode: 301 });
  const shown = entry ?? other;
  if (!shown) throw notFound();
  return shown;
}

/** The language of the text that this edition shows, which isn't always its own. */
export function writtenIn(
  entry: Entry & { readonly textLanguage: "Français" | "Kreol morisien" },
  edition: Language,
): TextLanguage {
  const language = shownIn(entry, edition);
  return language === "fr" && entry.textLanguage === "Kreol morisien" ? "mfe" : language;
}
