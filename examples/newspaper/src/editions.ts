import type { Language, TextLanguage } from "./languages";

interface Entry {
  readonly id: string;
  readonly languages: readonly Language[];
}

type Read<T> = (language: Language, ids: readonly string[]) => Promise<{ items: readonly T[] }>;

/** Lists are read in French, which has every entry. This puts the translation in place of each entry that has one. */
export async function translate<T extends Entry>(
  entries: readonly T[],
  edition: Language,
  read: Read<T>,
): Promise<readonly T[]> {
  const ids = entries.filter(({ languages }) => languages.includes(edition)).map(({ id }) => id);
  if (edition === "fr" || ids.length === 0) return entries;
  const { items } = await read(edition, ids);
  const translations = new Map(items.map((entry) => [entry.id, entry]));
  return entries.map((entry) => translations.get(entry.id) ?? entry);
}

/** The entries that staff chose, in their order. What isn't published is left out. */
export async function readChosen<T extends Entry>(
  ids: readonly string[],
  edition: Language,
  read: Read<T>,
): Promise<readonly T[]> {
  if (ids.length === 0) return [];
  const { items } = await read("fr", ids);
  const inFrench = new Map(items.map((entry) => [entry.id, entry]));
  const chosen = ids.map((id) => inFrench.get(id)).filter((entry) => entry !== undefined);
  return translate(chosen, edition, read);
}

/** The language of the text that this edition shows, which isn't always its own. */
export function writtenIn(
  { languages, textLanguage }: Entry & { readonly textLanguage: "Français" | "Kreol morisien" },
  edition: Language,
): TextLanguage {
  if (languages.includes(edition) ? edition === "en" : !languages.includes("fr")) return "en";
  return textLanguage === "Kreol morisien" ? "mfe" : "fr";
}
