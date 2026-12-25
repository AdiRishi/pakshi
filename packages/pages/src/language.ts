/** The languages in which Pakshi has texts of its own. */
export type TextLanguage = "en" | "fr";
/** The same texts in every language, so that the compiler finds one that is missing. */
export type Texts<Words> = { readonly [Name in TextLanguage]: Words };

export interface Language {
  /** Such as "en-GB". Dates and numbers follow it. */
  readonly tag: string;
  readonly texts: TextLanguage;
}

const known: readonly Language[] = [
  { tag: "en", texts: "en" },
  { tag: "fr", texts: "fr" },
];
const mainPart = (tag: string) => tag.toLowerCase().split("-")[0];

/** What the browser asks for, the most wanted first. */
const wantedIn = (acceptLanguage: string) =>
  acceptLanguage
    .split(",")
    .flatMap((range) => {
      const [tag = "", ...parameters] = range.split(";").map((part) => part.trim());
      const quality = Number(parameters.find((part) => part.startsWith("q="))?.slice(2) ?? 1);
      return tag && quality > 0 ? [{ tag: tag.toLowerCase(), quality }] : [];
    })
    .toSorted((one, other) => other.quality - one.quality)
    .map(({ tag }) => tag);

/**
 * The language of the visitor among those of the site. A site in other languages than Pakshi has
 * texts for gets the one of ours that the visitor prefers.
 */
export function chooseLanguage(acceptLanguage: string, siteLanguages: readonly string[]): Language {
  const ofSite = siteLanguages.flatMap((tag) => {
    const texts = known.find(({ texts: name }) => name === mainPart(tag))?.texts;
    return texts ? [{ tag, texts }] : [];
  });
  const offered = ofSite.length ? ofSite : known;
  for (const wanted of wantedIn(acceptLanguage)) {
    const found =
      offered.find(({ tag }) => tag.toLowerCase() === wanted) ??
      offered.find(({ texts }) => texts === mainPart(wanted));
    if (found) return found;
  }
  return offered[0] ?? { tag: "en", texts: "en" };
}
